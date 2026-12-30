/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { ModalHost } from './components/modals/ModalHost';
import {
  INITIAL_AGENTS,
  INITIAL_API_KEYS,
  INITIAL_EXECUTIONS,
  INITIAL_INTEGRATIONS,
  INITIAL_NOTIFICATIONS,
  INITIAL_TEMPLATES,
  INITIAL_WORKFLOWS,
} from './data/mockData';
import { AdminPage } from './pages/AdminPage';
import { AIAgentBuilderPage } from './pages/AIAgentBuilderPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { BillingPage } from './pages/BillingPage';
import { CodeWorkspacePage } from './pages/CodeWorkspacePage';
import { DashboardPage } from './pages/DashboardPage';
import { DrawingWorkspacePage } from './pages/DrawingWorkspacePage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { McpServerPage } from './pages/McpServerPage';
import { NodeLibraryPage } from './pages/NodeLibraryPage';
import { SecurityPage } from './pages/SecurityPage';
import {
  GlobalSearchPage,
  NotificationsCenterPage,
  ProfileAndInfoPage,
  SettingsPage,
} from './pages/SettingsAndMiscPages';
import { TemplatesPage } from './pages/TemplatesPage';
import { WorkflowEditorPage } from './pages/WorkflowEditorPage';
import { WorkflowsListPage } from './pages/WorkflowsListPage';
import type {
  AgentItem,
  ApiKeyItem,
  ExecutionItem,
  IntegrationItem,
  ModalType,
  NotificationItem,
  PageRoute,
  TemplateItem,
  WorkflowItem,
} from './types/flowpro';
import * as api from './services/api';

export default function App() {
  const [route, setRoute] = useState<PageRoute>('home');
  const [darkMode, setDarkMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [modal, setModal] = useState<ModalType>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    type: 'success' | 'info' | 'error';
  } | null>(null);

  const [workflows, setWorkflows] = useState<WorkflowItem[]>(INITIAL_WORKFLOWS);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>(INITIAL_WORKFLOWS[0].id);
  const [agents, setAgents] = useState<AgentItem[]>(INITIAL_AGENTS);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>(INITIAL_INTEGRATIONS);
  const [executions, setExecutions] = useState<ExecutionItem[]>(INITIAL_EXECUTIONS);
  const [templates, setTemplates] = useState<TemplateItem[]>(INITIAL_TEMPLATES);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>(INITIAL_API_KEYS);
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [currentPlan, setCurrentPlan] = useState<string>('Free');

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [route]);

  // Backend bootstrap: replace mock seeds with API data when available.
  useEffect(() => {
    let alive = true;
    api.bootstrap().then((b) => {
      if (!alive) return;
      if (b.workflows?.length) setWorkflows(b.workflows);
      if (b.agents?.length) setAgents(b.agents);
      if (b.integrations?.length) setIntegrations(b.integrations);
      if (b.executions?.length) setExecutions(b.executions);
      if (b.templates?.length) setTemplates(b.templates);
      if (b.apiKeys?.length) setApiKeys(b.apiKeys);
      if (b.notifications?.length) setNotifications(b.notifications as NotificationItem[]);
    }).catch(() => {});
    const unsub = api.subscribeEvents(() => {
      api.refreshExecutions().then((ex) => { if (alive && ex.length) setExecutions(ex); }).catch(() => {});
    });
    return () => { alive = false; unsub(); };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal({ type: 'quick-search' });
      }
      if (e.key === 'Escape') {
        setModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showToast = useCallback((message: string, type: 'success' | 'info' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, type });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  const activeWorkflow = workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0] ?? null;

  const handleToggleWorkflow = (id: string) => {
    const target0 = workflows.find((w) => w.id === id);
    if (target0) void api.patchWorkflow(id, { active: !target0.active }).catch(() => {});
    setWorkflows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, active: !w.active } : w))
    );
    const target = workflows.find((w) => w.id === id);
    if (target) {
      showToast(`${target.name} ${target.active ? 'paused' : 'activated'}`, 'info');
    }
  };

  const handleOpenWorkflow = (wf: WorkflowItem) => {
    setActiveWorkflowId(wf.id);
    setRoute('workflow-editor');
  };

  const handleCreateWorkflow = (name: string, description: string) => {
    const finish = (created: WorkflowItem) => {
      setWorkflows((prev) => [created, ...prev]);
      setActiveWorkflowId(created.id);
      showToast(`Created "${name}"`, 'success');
      setRoute('workflow-editor');
    };
    api.createWorkflow(name, description).then(finish).catch(() => {
      finish({
        id: `wf-${Date.now()}`, name, description, iconKey: 'sparkles', color: '#8950F5', bg: '#F0E9FF',
        active: false, lastRun: 'Never', executions: 0, successRate: 100, nodesCount: 1, tags: ['Custom'], updatedAt: 'Just now', folder: 'General',
      });
    });
  };

  const handleRenameWorkflow = (id: string, name: string) => {
    void api.patchWorkflow(id, { name }).catch(() => {});
    setWorkflows((prev) => prev.map((w) => (w.id === id ? { ...w, name, updatedAt: 'Just now' } : w)));
    showToast(`Renamed to "${name}"`, 'success');
  };

  const handleDuplicateWorkflow = (wf: WorkflowItem) => {
    api.duplicateWorkflow(wf.id).then((copy) => {
      setWorkflows((prev) => [copy, ...prev]);
      showToast(`Duplicated "${wf.name}"`, 'success');
    }).catch(() => {
      setWorkflows((prev) => [{ ...wf, id: `wf-${Date.now()}`, name: `${wf.name} (Copy)`, active: false, executions: 0, lastRun: 'Never', updatedAt: 'Just now' }, ...prev]);
      showToast(`Duplicated "${wf.name}"`, 'success');
    });
  };

  const handleDeleteWorkflow = (id: string) => {
    void api.deleteWorkflow(id).catch(() => {});
    setWorkflows((prev) => prev.filter((w) => w.id !== id));
    showToast('Workflow deleted', 'info');
  };

  const handleCreateAgent = (name: string, model: string, description: string) => {
    const finish = (newAgent: AgentItem) => {
      setAgents((prev) => [newAgent, ...prev]);
      showToast(`Created AI agent "${name}"`, 'success');
    };
    api.createAgent(name, model, description).then(finish).catch(() => {
      finish({
        id: `ag-${Date.now()}`, name, description, model,
        systemPrompt: `You are ${name}, a helpful FlowPro AI agent.`, temperature: 0.4, maxTokens: 2048,
        memoryType: 'buffer', memoryWindow: 10, outputFormat: 'text', personality: 'Helpful, clear, concise',
        tools: [{ id: 't-web', name: 'Web Search', iconKey: 'http', enabled: true }, { id: 't-code', name: 'Code Interpreter', iconKey: 'code', enabled: false }, { id: 't-sheets', name: 'Google Sheets', iconKey: 'sheets', enabled: false }],
        knowledgeSources: [], variables: [{ key: 'workspace', value: 'Demo' }], connectedAgentIds: [], runs: 0, status: 'draft', updatedAt: 'Just now',
      });
    });
  };

  const handleUpdateAgent = (updated: AgentItem) => {
    api.saveAgentDebounced(updated);
    setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
  };

  const handleDeleteAgent = (id: string) => {
    void api.deleteAgent(id).catch(() => {});
    setAgents((prev) => prev.filter((a) => a.id !== id));
    showToast('Agent removed', 'info');
  };

  const handleToggleIntegration = (id: string, connected: boolean) => {
    const target = integrations.find((i) => i.id === id);
    const apply = () => {
      setIntegrations((prev) =>
        prev.map((app) =>
          app.id === id
            ? { ...app, connected, accountLabel: connected ? app.accountLabel ?? 'islam@flowpro.demo' : undefined, lastSynced: connected ? 'Just now' : undefined }
            : app
        )
      );
      showToast(connected ? `Connected ${target?.name ?? 'integration'} (demo)` : `Disconnected ${target?.name ?? 'integration'}`, connected ? 'success' : 'info');
    };
    const call = connected ? api.connectIntegration(id) : api.disconnectIntegration(id);
    call.then(apply).catch((e: Error) => showToast(e.message, 'error'));
  };

  const handleCreateApiKey = (name: string, scope: string) => {
    const finish = (k: ApiKeyItem) => { setApiKeys((prev) => [k, ...prev]); showToast(`Created API key "${name}"`, 'success'); };
    api.createApiKey(name, scope).then(finish).catch(() => finish({
      id: `key-${Date.now()}`, name, prefix: `fp-demo-••••${Math.floor(1000 + Math.random() * 8999)}`, scope, status: 'active', createdAt: 'Dec 27, 2026', lastUsed: 'Just now',
    }));
  };

  const handleDeleteApiKey = (id: string) => {
    void api.deleteApiKey(id).catch(() => {});
    setApiKeys((prev) => prev.filter((k) => k.id !== id));
    showToast('API key revoked (demo)', 'info');
  };

  const handleUseTemplate = (name: string) => {
    const tpl = templates.find((t) => t.name === name);
    if (tpl) {
      api.importTemplate(tpl.id).then((wf) => {
        setWorkflows((prev) => [wf, ...prev]);
        setActiveWorkflowId(wf.id);
        showToast(`Created "${wf.name}" from template`, 'success');
        setRoute('workflow-editor');
      }).catch(() => handleCreateWorkflow(name, `Created from template "${name}".`));
      return;
    }
    handleCreateWorkflow(name, `Created from template "${name}".`);
  };

  const handleRetryExecution = (id: string) => {
    api.retryExecution(id).then(async () => {
      showToast(`Retried ${id} — queued on backend worker`, 'success');
      try { const ex = await api.refreshExecutions(); if (ex.length) setExecutions(ex); } catch { /* SSE will refresh */ }
    }).catch((e: Error) => showToast(e.message, 'error'));
  };

  const handleCancelExecution = (id: string) => {
    api.cancelExecution(id).then(() => {
      setExecutions((prev) => prev.map((ex) => (ex.id === id ? { ...ex, status: 'failed' as const, errorMessage: 'Cancelled by user.' } : ex)));
      showToast(`Cancelled execution ${id}`, 'info');
    }).catch((e: Error) => showToast(e.message, 'error'));
  };

  const handleMarkAllRead = () => {
    void api.markNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    showToast('All notifications marked read', 'info');
  };

  const renderPage = () => {
    switch (route) {
      case 'home':
        return (
          <DashboardPage
            workflows={workflows}
            executions={executions}
            onToggleWorkflow={handleToggleWorkflow}
            onOpenWorkflow={handleOpenWorkflow}
            onNavigate={setRoute}
            onOpenModal={setModal}
            darkMode={darkMode}
          />
        );
      case 'workflows':
        return (
          <WorkflowsListPage
            workflows={workflows}
            onToggleWorkflow={handleToggleWorkflow}
            onOpenWorkflow={handleOpenWorkflow}
            onOpenModal={setModal}
          />
        );
      case 'workflow-editor':
        return (
          <WorkflowEditorPage
            workflow={activeWorkflow}
            onBack={() => setRoute('workflows')}
            onOpenModal={setModal}
            onToast={showToast}
          />
        );
      case 'agents':
        return (
          <AIAgentBuilderPage
            agents={agents}
            onUpdateAgent={handleUpdateAgent}
            onOpenModal={setModal}
            onToast={showToast}
          />
        );
      case 'nodes':
        return <NodeLibraryPage onNavigate={setRoute} onToast={showToast} />;
      case 'integrations':
        return <IntegrationsPage integrations={integrations} onOpenModal={setModal} />;
      case 'mcp':
        return <McpServerPage agents={agents} onToast={showToast} />;
      case 'executions':
        return <ExecutionsPage executions={executions} onOpenModal={setModal} />;
      case 'templates':
        return (
          <TemplatesPage
            templates={templates}
            onToggleFavorite={(id) => {
              void api.toggleTemplateFavorite(id);
              setTemplates((prev) => prev.map((t) => (t.id === id ? { ...t, favorite: !t.favorite } : t)));
            }}
            onUseTemplate={handleUseTemplate}
            onOpenModal={setModal}
          />
        );
      case 'security':
        return (
          <SecurityPage
            apiKeys={apiKeys}
            integrations={integrations}
            onOpenModal={setModal}
            onToast={showToast}
          />
        );
      case 'billing':
        return (
          <BillingPage
            currentPlan={currentPlan}
            onOpenModal={setModal}
            onToast={showToast}
          />
        );
      case 'admin':
        return <AdminPage onToast={showToast} />;
      case 'code':
        return <CodeWorkspacePage onToast={showToast} />;
      case 'drawing':
        return <DrawingWorkspacePage onToast={showToast} />;
      case 'analytics':
        return <AnalyticsPage />;
      case 'settings':
        return (
          <SettingsPage
            darkMode={darkMode}
            onToggleDark={() => setDarkMode((d) => !d)}
            onToast={showToast}
            onOpenModal={setModal}
          />
        );
      case 'search':
        return (
          <GlobalSearchPage
            query={searchQuery}
            workflows={workflows}
            agents={agents}
            integrations={integrations}
            templates={templates}
            onNavigate={setRoute}
          />
        );
      case 'notifications':
        return (
          <NotificationsCenterPage
            notifications={notifications}
            onMarkAllRead={handleMarkAllRead}
          />
        );
      case 'profile':
      case 'help':
      case 'docs':
      case 'about':
      case 'states':
      case 'not-found':
      case 'maintenance':
        return <ProfileAndInfoPage mode={route} onNavigate={setRoute} />;
      default:
        return <ProfileAndInfoPage mode="not-found" onNavigate={setRoute} />;
    }
  };

  return (
    <AppShell
      route={route}
      onNavigate={setRoute}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      notifications={notifications}
      onMarkAllRead={handleMarkAllRead}
      onOpenModal={setModal}
      toast={toast}
    >
      {renderPage()}
      <ModalHost
        modal={modal}
        onClose={() => setModal(null)}
        onNavigate={setRoute}
        onToast={showToast}
        onCreateWorkflow={handleCreateWorkflow}
        onRenameWorkflow={handleRenameWorkflow}
        onDuplicateWorkflow={handleDuplicateWorkflow}
        onDeleteWorkflow={handleDeleteWorkflow}
        onCreateAgent={handleCreateAgent}
        onDeleteAgent={handleDeleteAgent}
        onToggleIntegration={handleToggleIntegration}
        onCreateApiKey={handleCreateApiKey}
        onDeleteApiKey={handleDeleteApiKey}
        onUseTemplate={handleUseTemplate}
        onRetryExecution={handleRetryExecution}
        onCancelExecution={handleCancelExecution}
        onRunWorkflow={(workflowName) => {
          const wf = workflows.find((w) => w.name === workflowName) ?? activeWorkflow;
          if (wf) {
            api.executeWorkflow(wf.id).then(async () => {
              showToast(`Executed "${workflowName}" — queued on backend worker`, 'success');
              try { const ex = await api.refreshExecutions(); if (ex.length) setExecutions(ex); } catch { /* SSE refresh */ }
            }).catch((e: Error) => showToast(e.message, 'error'));
          }
          setRoute('executions');
        }}
        onSelectPlan={(plan) => {
          setCurrentPlan(plan);
          void api.setDemoPlan(plan);
          showToast(`Demo workspace switched to ${plan} plan preview`, 'success');
        }}
      />
    </AppShell>
  );
}
