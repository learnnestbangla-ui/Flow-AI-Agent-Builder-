export type PageRoute =
  | 'home'
  | 'workflows'
  | 'workflow-editor'
  | 'agents'
  | 'nodes'
  | 'integrations'
  | 'executions'
  | 'templates'
  | 'security'
  | 'billing'
  | 'admin'
  | 'code'
  | 'drawing'
  | 'analytics'
  | 'settings'
  | 'search'
  | 'notifications'
  | 'profile'
  | 'help'
  | 'docs'
  | 'about'
  | 'states'
  | 'not-found'
  | 'maintenance';

export type NodeCategory = 'triggers' | 'actions' | 'ai' | 'logic' | 'transform' | 'utility';

export interface NodeLibraryItem {
  id: string;
  name: string;
  subtitle: string;
  category: NodeCategory;
  iconKey: string;
  color: string;
  bg: string;
  description: string;
  inputs: string[];
  outputs: string[];
  configFields: { key: string; label: string; type: 'text' | 'select' | 'toggle' | 'textarea'; defaultValue: string; options?: string[] }[];
  favorite?: boolean;
  recent?: boolean;
  custom?: boolean;
  executionCapability?: 'executable' | 'partial' | 'trigger-registration' | 'metadata-only';
  capabilityLabel?: string;
}

export interface WorkflowItem {
  id: string;
  name: string;
  description: string;
  iconKey: string;
  color: string;
  bg: string;
  active: boolean;
  lastRun: string;
  executions: number;
  successRate: number | null;
  nodesCount: number;
  tags: string[];
  updatedAt: string;
  folder: string;
}

export interface AgentItem {
  id: string;
  name: string;
  description: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  memoryType: 'buffer' | 'summary' | 'vector' | 'none';
  memoryWindow: number;
  outputFormat: 'text' | 'json' | 'markdown';
  personality: string;
  tools: { id: string; name: string; iconKey: string; enabled: boolean }[];
  knowledgeSources: { id: string; name: string; type: string; size: string }[];
  variables: { key: string; value: string }[];
  connectedAgentIds: string[];
  runs: number;
  status: 'active' | 'draft';
  updatedAt: string;
}

export type IntegrationCategory =
  | 'popular'
  | 'ai'
  | 'communication'
  | 'productivity'
  | 'database'
  | 'developer';

export interface IntegrationItem {
  id: string;
  name: string;
  description: string;
  categories: IntegrationCategory[];
  iconKey: string;
  color: string;
  bg: string;
  connected: boolean;
  status?: string;
  mode?: string;
  authType: 'oauth' | 'apikey' | 'webhook' | string;
  permissions: string[];
  accountLabel?: string;
  lastSynced?: string;
}

export type ExecutionStatus = 'success' | 'running' | 'waiting' | 'failed';

export interface ExecutionStepLog {
  time: string;
  node: string;
  message: string;
  status: ExecutionStatus;
  durationMs: number;
}

export interface ExecutionItem {
  id: string;
  workflowId: string;
  workflowName: string;
  status: ExecutionStatus;
  startedAt: string;
  startedAtIso?: string;
  durationSec: number;
  stepsCompleted: number;
  totalSteps: number;
  errorsCount: number;
  trigger: string;
  logs: ExecutionStepLog[];
  inputData: Record<string, unknown>;
  outputData: Record<string, unknown>;
  errorMessage?: string;
}

export type TemplateCategory =
  | 'ai'
  | 'business'
  | 'productivity'
  | 'marketing'
  | 'sales'
  | 'ecommerce'
  | 'support'
  | 'developer';

export interface TemplateItem {
  id: string;
  name: string;
  description: string;
  category: TemplateCategory;
  iconKey: string;
  color: string;
  bg: string;
  uses: number;
  rating: number;
  steps: { label: string; iconKey: string; color: string; bg: string }[];
  features: string[];
  favorite?: boolean;
  mine?: boolean;
  recent?: boolean;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  scope: string;
  status: 'active' | 'revoked';
  createdAt: string;
  lastUsed: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  time: string;
  type: 'success' | 'info' | 'warning' | 'error';
  read: boolean;
}

export type ModalType =
  | null
  | { type: 'create-workflow' }
  | { type: 'rename-workflow'; workflow: WorkflowItem }
  | { type: 'duplicate-workflow'; workflow: WorkflowItem }
  | { type: 'delete-workflow'; workflow: WorkflowItem }
  | { type: 'share-workflow'; workflowName: string }
  | { type: 'import-workflow' }
  | { type: 'export-workflow'; workflowName: string }
  | { type: 'run-workflow'; workflowName: string }
  | { type: 'create-agent' }
  | { type: 'delete-agent'; agent: AgentItem }
  | { type: 'connect-integration'; integration: IntegrationItem }
  | { type: 'disconnect-integration'; integration: IntegrationItem }
  | { type: 'custom-api' }
  | { type: 'create-apikey' }
  | { type: 'delete-apikey'; apiKey: ApiKeyItem }
  | { type: 'execution-details'; execution: ExecutionItem }
  | { type: 'retry-execution'; execution: ExecutionItem }
  | { type: 'cancel-execution'; execution: ExecutionItem }
  | { type: 'download-logs'; executionId: string }
  | { type: 'template-preview'; template: TemplateItem }
  | { type: 'save-template' }
  | { type: 'upgrade-plan'; targetPlan: string }
  | { type: 'downgrade-plan'; targetPlan: string }
  | { type: 'feedback' }
  | { type: 'shortcuts' }
  | { type: 'help' }
  | { type: 'quick-search' }
  | { type: 'success'; title: string; message: string }
  | { type: 'warning'; title: string; message: string }
  | { type: 'error'; title: string; message: string }
  | { type: 'confirm'; title: string; message: string; confirmLabel?: string; onConfirm: () => void };
