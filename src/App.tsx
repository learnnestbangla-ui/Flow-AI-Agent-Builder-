/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { ModalHost } from './components/modals/ModalHost';
import { AdminPage } from './pages/AdminPage';
import { AIAgentBuilderPage } from './pages/AIAgentBuilderPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { BillingPage } from './pages/BillingPage';
import { CodeWorkspacePage } from './pages/CodeWorkspacePage';
import { DashboardPage } from './pages/DashboardPage';
import { DrawingWorkspacePage } from './pages/DrawingWorkspacePage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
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

  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>('');
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [executions, setExecutions] = useState<ExecutionItem[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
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
      if (b.workflows) setWorkflows(b.workflows);
      if (b.agents) setAgents(b.agents);
      if (b.integrations) setIntegrations(b.integrations);
      if (b.executions) setExecutions(b.executions);
      if (b.templates) setTemplates(b.templates);
      if (b.apiKeys) setApiKeys(b.apiKeys);
      if (b.notifications) setNotifications(b.notifications as NotificationItem[]);
    }).catch(() => {});
    const unsub = api.subscribeEvents(() => {
      api.refreshExecutions().then((ex) => { if (alive) setExecutions(ex); }).catch(() => {});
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
    const target = workflows.find((w) => w.id === id);
    if (!target) return;
    void api.patchWorkflow(id, { active: !target.active }).then(() => {
      setWorkflows((prev) => prev.map((w) => (w.id === id ? { ...w, active: !target.active } : w)));
      showToast(`${target.name} ${target.active ? 'paused' : 'activated'}`, 'info');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleOpenWorkflow = (wf: WorkflowItem) => {
    setActiveWorkflowId(wf.id);
    setRoute('workflow-editor');
  };

  const handleCreateWorkflow = (name: string, description: string, definition?: Record<string, unknown>) => {
    void api.createWorkflow(name, description, definition).then((created) => {
      setWorkflows((prev) => [created, ...prev]);
      setActiveWorkflowId(created.id);
      showToast(`Created "${name}"`, 'success');
      setRoute('workflow-editor');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleRenameWorkflow = (id: string, name: string) => {
    void api.patchWorkflow(id, { name }).then(() => {
      setWorkflows((prev) => prev.map((w) => (w.id === id ? { ...w, name, updatedAt: 'Just now' } : w)));
      showToast(`Renamed to "${name}"`, 'success');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleDuplicateWorkflow = (wf: WorkflowItem) => {
    void api.duplicateWorkflow(wf.id).then((copy) => {
      setWorkflows((prev) => [copy, ...prev]);
      showToast(`Duplicated "${wf.name}"`, 'success');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleDeleteWorkflow = (id: string) => {
    void api.deleteWorkflow(id).then(() => {
      setWorkflows((prev) => prev.filter((w) => w.id !== id));
      showToast('Workflow deleted', 'info');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleCreateAgent = (name: string, model: string, description: string) => {
    void api.createAgent(name, model, description).then((newAgent) => {
      setAgents((prev) => [newAgent, ...prev]);
      showToast(`Created AI agent "${name}"`, 'success');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleUpdateAgent = (updated: AgentItem) => {
    api.saveAgentDebounced(updated).catch((error: Error) => showToast(error.message, 'error'));
    setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
  };

  const handleDeleteAgent = (id: string) => {
    void api.deleteAgent(id).then(() => {
      setAgents((prev) => prev.filter((a) => a.id !== id));
      showToast('Agent removed', 'info');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleToggleIntegration = (id: string, connect: boolean, credential?: string) => {
    const call = connect ? api.connectIntegration(id, credential) : api.disconnectIntegration(id);
    void call.then((response: any) => {
      setIntegrations((prev) => prev.map((app) => app.id === id ? {
        ...app,
        connected: Boolean(response.connected) && response.mode !== 'demo',
        status: response.status ?? (connect ? 'configuration-required' : 'disconnected'),
        mode: response.mode ?? 'configuration-required',
        accountLabel: response.accountLabel,
        lastSynced: response.lastSynced,
      } : app));
      const message = response.mode === 'demo' ? 'Demo connection only — no external account was connected.' : response.note ?? (connect ? 'Integration updated.' : 'Integration disconnected.');
      showToast(message, response.mode === 'demo' ? 'info' : 'success');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleCreateApiKey = (name: string, scope: string) => api.createApiKey(name, scope).then((key) => {
    setApiKeys((prev) => [api.toApiKey(key), ...prev]);
    return key;
  });

  const handleDeleteApiKey = (id: string) => {
    void api.deleteApiKey(id).then(() => {
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
      showToast('API key revoked', 'success');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleUseTemplate = (name: string) => {
    const template = templates.find((t) => t.name === name);
    if (!template) { showToast('Template not found.', 'error'); return; }
    void api.importTemplate(template.id).then((wf) => {
      setWorkflows((prev) => [wf, ...prev]);
      setActiveWorkflowId(wf.id);
      showToast(`Created "${wf.name}" from template`, 'success');
      setRoute('workflow-editor');
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const refreshAfterExecution = async () => {
    try { setExecutions(await api.refreshExecutions()); } catch { /* SSE will retry */ }
  };
  const handleRetryExecution = (id: string) => {
    void api.retryExecution(id).then(async () => {
      showToast(`Retried ${id} — queued on backend worker`, 'success');
      await refreshAfterExecution();
    }).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleCancelExecution = (id: string) => {
    void api.cancelExecution(id).then(refreshAfterExecution).then(() => showToast('Cancellation requested.', 'info')).catch((error: Error) => showToast(error.message, 'error'));
  };

  const handleMarkAllRead = () => {
    void api.markNotificationsRead().then(() => {
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      showToast('All notifications marked read', 'info');
    }).catch((error: Error) => showToast(error.message, 'error'));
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
        return <IntegrationsPage integrations={integrations} onOpenModal={setModal} onToast={showToast} />;
      case 'executions':
        return <ExecutionsPage executions={executions} onOpenModal={setModal} />;
      case 'templates':
        return (
          <TemplatesPage
            templates={templates}
            onToggleFavorite={(id) => {
              void api.toggleTemplateFavorite(id).then((updated: TemplateItem) => {
                setTemplates((prev) => prev.map((t) => (t.id === id ? { ...t, favorite: Boolean(updated.favorite) } : t)));
              }).catch((error: Error) => showToast(error.message, 'error'));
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
            onNavigate={setRoute}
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
        onTemplateCreated={(template) => setTemplates((prev) => [template, ...prev])}
        onRetryExecution={handleRetryExecution}
        onCancelExecution={handleCancelExecution}
        onRunWorkflow={(workflowName) => {
          const wf = workflows.find((w) => w.name === workflowName) ?? activeWorkflow;
          if (!wf) { showToast('Workflow not found; execution was not queued.', 'error'); return; }
          void api.executeWorkflow(wf.id).then(async () => {
            showToast(`Execution for "${workflowName}" queued on the backend worker`, 'success');
            try { const ex = await api.refreshExecutions(); if (ex.length) setExecutions(ex); } catch { /* SSE refresh */ }
            setRoute('executions');
          }).catch((e: Error) => showToast(e.message, 'error'));
        }}
        onSelectPlan={(plan) => {
          void api.setDemoPlan(plan).then((response: any) => {
            setCurrentPlan(plan);
            showToast(response.mode === 'demo' ? `Demo plan preview set to ${plan}; no payment was processed.` : `Plan preview set to ${plan}.`, response.mode === 'demo' ? 'info' : 'success');
          }).catch((error: Error) => showToast(error.message, 'error'));
        }}
      />
    </AppShell>
  );
}
