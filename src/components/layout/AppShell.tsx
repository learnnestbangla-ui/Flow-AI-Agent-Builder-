import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  ChevronDown,
  Code2,
  CreditCard,
  GitBranch,
  HelpCircle,
  Home,
  LayoutGrid,
  Menu,
  Moon,
  Palette,
  Plug2,
  Search,
  Settings,
  ShieldCheck,
  ShieldEllipsis,
  Sun,
  X, Server,} from 'lucide-react';
import type { ModalType, NotificationItem, PageRoute } from '../../types/flowpro';
import { ClayAvatar } from '../ui/ClayPrimitives';
import { FlowProLogo } from '../ui/ServiceIcon';

interface AppShellProps {
  route: PageRoute;
  onNavigate: (route: PageRoute) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  notifications: NotificationItem[];
  onMarkAllRead: () => void;
  onOpenModal: (m: ModalType) => void;
  toast: { id: number; message: string; type: 'success' | 'info' | 'error' } | null;
  children: React.ReactNode;
}

const NAV_ITEMS: { route: PageRoute; label: string; icon: React.ReactNode }[] = [
  { route: 'home', label: 'Home', icon: <Home size={18} /> },
  { route: 'workflows', label: 'Workflows', icon: <GitBranch size={18} /> },
  { route: 'agents', label: 'AI Agents', icon: <Bot size={18} /> },
  { route: 'nodes', label: 'Node Library', icon: <Boxes size={18} /> },
  { route: 'integrations', label: 'Integrations', icon: <Plug2 size={18} /> },
  { route: 'mcp', label: 'MCP Servers', icon: <Server size={18} /> },
  { route: 'executions', label: 'Executions', icon: <Activity size={18} /> },
  { route: 'templates', label: 'Templates', icon: <LayoutGrid size={18} /> },
  { route: 'security', label: 'Security', icon: <ShieldCheck size={18} /> },
  { route: 'code', label: 'Code Workspace', icon: <Code2 size={18} /> },
  { route: 'drawing', label: 'Drawing', icon: <Palette size={18} /> },
  { route: 'analytics', label: 'Analytics', icon: <BarChart3 size={18} /> },
  { route: 'settings', label: 'Settings', icon: <Settings size={18} /> },
];

const WORKSPACES = ['Demo Workspace', 'Marketing Ops', 'AI Support Lab'];

export function AppShell({
  route,
  onNavigate,
  searchQuery,
  onSearchChange,
  darkMode,
  onToggleDark,
  notifications,
  onMarkAllRead,
  onOpenModal,
  toast,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspace, setWorkspace] = useState(WORKSPACES[0]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const isRouteActive = (itemRoute: PageRoute) => {
    if (itemRoute === 'workflows' && route === 'workflow-editor') return true;
    return route === itemRoute;
  };

  const navigate = (target: PageRoute) => {
    onNavigate(target);
    setMobileMenuOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
    setWorkspaceOpen(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full px-3.5 py-4 bg-white dark:bg-[#171522] border-r border-[#ECEAF1] dark:border-[#2C283E]">
      {/* Brand */}
      <button
        type="button"
        onClick={() => navigate('home')}
        className="flex items-center gap-2.5 px-2 py-1.5 mb-5 text-left cursor-pointer group"
      >
        <FlowProLogo size={34} />
        <span className="text-[20px] font-extrabold tracking-tight text-[#24232B] dark:text-white whitespace-nowrap">
          Flow<span className="text-[#8950F5]">Pro</span>
        </span>
      </button>

      {/* Primary Nav */}
      <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto pr-0.5">
        {NAV_ITEMS.map((item) => {
          const active = isRouteActive(item.route);
          return (
            <button
              key={item.route}
              type="button"
              onClick={() => navigate(item.route)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-[13.5px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
                active
                  ? 'clay-nav-active text-white'
                  : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] hover:text-[#24232B] dark:hover:text-white'
              }`}
            >
              <span className="shrink-0">{item.icon}</span>
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-[#ECEAF1] dark:border-[#2C283E] space-y-1">
          <button
            type="button"
            onClick={() => navigate('billing')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-[13.5px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
              route === 'billing'
                ? 'clay-nav-active text-white'
                : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] hover:text-[#24232B] dark:hover:text-white'
            }`}
          >
            <CreditCard size={18} />
            <span>Subscription</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('admin')}
            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-[13.5px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap ${
              route === 'admin'
                ? 'clay-nav-active text-white'
                : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] hover:text-[#24232B] dark:hover:text-white'
            }`}
          >
            <ShieldEllipsis size={18} />
            <span>Admin Panel</span>
          </button>
        </div>
      </nav>

      {/* Upgrade Card (matching reference images) */}
      <div className="clay-banner p-4 mt-4 text-center shrink-0">
        <p className="text-[13px] font-bold text-[#24232B] dark:text-white">Upgrade to Pro</p>
        <p className="text-[11.5px] text-[#757282] dark:text-[#B7B3C7] mt-0.5 mb-3">
          Get more features
        </p>
        <button
          type="button"
          onClick={() => navigate('billing')}
          className="clay-btn-primary w-full py-2 text-xs font-bold cursor-pointer"
        >
          Upgrade
        </button>
      </div>
    </div>
  );

  const isEditorFull = route === 'workflow-editor';

  return (
    <div className="min-h-screen flex bg-[#FFFFFF] dark:bg-[#111019] text-[#24232B] dark:text-[#F4F2FA]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[238px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Out Sidebar */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close navigation menu"
            className="absolute inset-0 bg-[#1B1633]/40 backdrop-blur-[2px] cursor-pointer"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-[264px] max-w-[82vw] h-full shadow-2xl z-10">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close menu"
              className="clay-btn-secondary w-9 h-9 flex items-center justify-center absolute top-3.5 right-3.5 z-20 cursor-pointer"
            >
              <X size={16} />
            </button>
            {sidebarContent}
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-[62px] sm:h-[68px] px-3 sm:px-6 flex items-center justify-between gap-3 bg-white/90 dark:bg-[#111019]/90 backdrop-blur-md border-b border-[#ECEAF1] dark:border-[#2C283E]">
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden clay-btn-secondary w-10 h-10 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu size={18} />
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                navigate('search');
              }}
              className="relative flex-1 max-w-md min-w-0"
            >
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#92909D] pointer-events-none"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search..."
                aria-label="Global search"
                className="clay-input w-full h-10 pl-10 pr-3 text-sm placeholder:text-[#92909D]"
              />
            </form>

            {/* Workspace Selector */}
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => {
                  setWorkspaceOpen((o) => !o);
                  setNotifOpen(false);
                  setProfileOpen(false);
                }}
                className="clay-btn-secondary h-10 px-3.5 flex items-center gap-2 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <span className="truncate max-w-[130px]">{workspace}</span>
                <ChevronDown size={14} className="text-[#92909D]" />
              </button>
              {workspaceOpen ? (
                <div className="clay-card-sm absolute left-0 mt-2 w-52 p-2 z-40">
                  {WORKSPACES.map((ws) => (
                    <button
                      key={ws}
                      type="button"
                      onClick={() => {
                        setWorkspace(ws);
                        setWorkspaceOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                        ws === workspace
                          ? 'bg-[#F0E9FF] dark:bg-[#2A2147] text-[#7040E8] dark:text-[#C5AEFF]'
                          : 'hover:bg-[#F8F7FB] dark:hover:bg-[#231F36]'
                      }`}
                    >
                      {ws}
                    </button>
                  ))}
                  <div className="my-1 border-t border-[#ECEAF1] dark:border-[#2C283E]" />
                  <button
                    type="button"
                    onClick={() => navigate('settings')}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-[#757282] dark:text-[#B7B3C7] hover:bg-[#F8F7FB] dark:hover:bg-[#231F36] cursor-pointer"
                  >
                    Workspace Settings
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Light mode' : 'Dark mode'}
              className="clay-btn-secondary w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer text-[#5F5C6E] dark:text-[#E2DCF5]"
            >
              {darkMode ? <Sun size={17} /> : <Moon size={17} />}
            </button>

            <button
              type="button"
              onClick={() => onOpenModal({ type: 'help' })}
              aria-label="Help and documentation"
              className="hidden sm:flex clay-btn-secondary w-10 h-10 items-center justify-center cursor-pointer text-[#5F5C6E] dark:text-[#E2DCF5]"
            >
              <HelpCircle size={17} />
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                  setWorkspaceOpen(false);
                }}
                aria-label="Notifications"
                className="clay-btn-secondary w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center cursor-pointer relative text-[#5F5C6E] dark:text-[#E2DCF5]"
              >
                <Bell size={17} />
                {unreadCount > 0 ? (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#8950F5] text-white text-[10px] font-bold flex items-center justify-center shadow-sm">
                    {unreadCount}
                  </span>
                ) : null}
              </button>
              {notifOpen ? (
                <div className="clay-card absolute right-0 mt-2 w-80 max-w-[90vw] p-4 z-40">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-bold text-[#24232B] dark:text-white">Notifications</h3>
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-xs font-semibold text-[#8950F5] hover:underline cursor-pointer"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {notifications.map((nt) => (
                      <div
                        key={nt.id}
                        className={`p-3 rounded-2xl border ${
                          nt.read
                            ? 'bg-transparent border-[#ECEAF1] dark:border-[#2C283E]'
                            : 'bg-[#F8F5FF] dark:bg-[#241D3C] border-[#E8DFFE] dark:border-[#3A2E66]'
                        }`}
                      >
                        <p className="text-xs font-bold text-[#24232B] dark:text-white">{nt.title}</p>
                        <p className="text-[11.5px] text-[#757282] dark:text-[#B7B3C7] mt-0.5">{nt.description}</p>
                        <p className="text-[10.5px] text-[#92909D] mt-1">{nt.time}</p>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('notifications')}
                    className="clay-btn-secondary w-full py-2 text-xs font-semibold mt-3 cursor-pointer"
                  >
                    Open Notifications Center
                  </button>
                </div>
              ) : null}
            </div>

            {/* Profile Placeholder */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                  setWorkspaceOpen(false);
                }}
                aria-label="User profile menu"
                className="flex items-center gap-2 rounded-full p-0.5 cursor-pointer hover:opacity-90 transition-opacity"
              >
                <ClayAvatar name="Islam" size={36} />
              </button>
              {profileOpen ? (
                <div className="clay-card-sm absolute right-0 mt-2 w-56 p-2 z-40">
                  <div className="px-3 py-2 border-b border-[#ECEAF1] dark:border-[#2C283E] mb-1">
                    <p className="text-sm font-bold text-[#24232B] dark:text-white">Islam</p>
                    <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">Demo Workspace</p>
                  </div>
                  {[
                    { label: 'Profile Preview', target: 'profile' as PageRoute },
                    { label: 'Workspace Settings', target: 'settings' as PageRoute },
                    { label: 'Documentation', target: 'docs' as PageRoute },
                    { label: 'UI States Gallery', target: 'states' as PageRoute },
                    { label: 'About FlowPro', target: 'about' as PageRoute },
                  ].map((item) => (
                    <button
                      key={item.target}
                      type="button"
                      onClick={() => navigate(item.target)}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-[#24232B] dark:text-[#EAE7F5] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] cursor-pointer"
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenModal({ type: 'shortcuts' });
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-[#24232B] dark:text-[#EAE7F5] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] cursor-pointer"
                  >
                    Keyboard Shortcuts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      onOpenModal({ type: 'feedback' });
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold text-[#8950F5] hover:bg-[#F5F2FD] dark:hover:bg-[#231F36] cursor-pointer"
                  >
                    Send Feedback
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className={`flex-1 ${isEditorFull ? 'p-2 sm:p-4 pb-20 lg:pb-4' : 'p-4 sm:p-6 lg:p-7 pb-24 lg:pb-8'} max-w-[1440px] w-full mx-auto`}>
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[58px] bg-white/95 dark:bg-[#171522]/95 backdrop-blur-md border-t border-[#ECEAF1] dark:border-[#2C283E] grid grid-cols-5 items-center px-1"
      >
        {[
          { route: 'home' as PageRoute, label: 'Home', icon: <Home size={19} /> },
          { route: 'workflows' as PageRoute, label: 'Flows', icon: <GitBranch size={19} /> },
          { route: 'agents' as PageRoute, label: 'Agents', icon: <Bot size={19} /> },
          { route: 'executions' as PageRoute, label: 'Runs', icon: <Activity size={19} /> },
          { route: 'templates' as PageRoute, label: 'Templates', icon: <LayoutGrid size={19} /> },
        ].map((tab) => {
          const active = isRouteActive(tab.route);
          return (
            <button
              key={tab.route}
              type="button"
              onClick={() => navigate(tab.route)}
              className={`flex flex-col items-center justify-center gap-0.5 h-full rounded-xl cursor-pointer transition-colors ${
                active ? 'text-[#8950F5]' : 'text-[#92909D]'
              }`}
            >
              {tab.icon}
              <span className="text-[10px] font-semibold">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast feedback */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-50 clay-card-sm px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm font-semibold ${
            toast.type === 'error'
              ? 'border-[#F7B9BE] text-[#C93B47] dark:text-[#FF8C96]'
              : toast.type === 'success'
              ? 'border-[#B6EBD2] text-[#1E8E5E] dark:text-[#63E6AB]'
              : 'border-[#E0D3FE] text-[#7040E8] dark:text-[#C5AEFF]'
          }`}
        >
          <span>{toast.message}</span>
        </div>
      ) : null}
    </div>
  );
}
