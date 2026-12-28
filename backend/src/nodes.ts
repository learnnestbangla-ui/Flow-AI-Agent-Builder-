import library from './nodeLibrary.json' with { type: 'json' };

export type NodeExecutionCapability = 'executable' | 'partial' | 'trigger-registration' | 'metadata-only';
export interface NodeDefinition {
  type: string; name: string; subtitle: string; category: string; iconKey: string;
  color: string; bg: string; description: string; inputs: string[]; outputs: string[];
  configFields: { key: string; label: string; type: string; defaultValue: string; options?: string[] }[];
  favorite?: boolean; recent?: boolean; custom?: boolean; version: string;
  /** True only when the handler is fully implemented; partial handlers are labelled separately. */
  executable: boolean; partiallyExecutable: boolean; executionCapability: NodeExecutionCapability;
  capabilityLabel: string; handler: string;
}
/** Handler kinds implemented by the engine. Anything else is metadata-only. */
const HANDLERS: Record<string, string> = {
  'n-webhook': 'trigger-passthrough', 'n-schedule': 'trigger-passthrough', 'n-gmail-trig': 'trigger-passthrough',
  'n-telegram-trig': 'trigger-passthrough', 'n-form-trig': 'trigger-passthrough', 'n-manual-trig': 'trigger-passthrough',
  'n-db-trig': 'trigger-passthrough',
  'n-http': 'http', 'n-send-email': 'integration-action', 'n-sheets': 'integration-action',
  'n-telegram-msg': 'integration-action', 'n-discord': 'integration-action', 'n-slack': 'integration-action',
  'n-db-ops': 'db-ops',
  'n-if': 'if', 'n-switch': 'switch', 'n-merge': 'merge', 'n-loop': 'loop', 'n-filter': 'filter', 'n-wait': 'wait', 'n-router': 'router',
  'n-ai-agent': 'ai', 'n-llm': 'ai', 'n-chat-model': 'ai', 'n-memory': 'memory', 'n-ai-tools': 'ai-tools',
  'n-embeddings': 'embeddings', 'n-vector': 'vector', 'n-structured': 'structured',
  'n-transform-json': 'transform', 'n-code-js': 'transform',
  'n-date': 'date', 'n-custom': 'metadata-only',
};
const CAPABILITIES: Record<string, NodeExecutionCapability> = {
  'n-webhook': 'partial', 'n-schedule': 'partial', 'n-gmail-trig': 'trigger-registration', 'n-telegram-trig': 'trigger-registration',
  'n-form-trig': 'trigger-registration', 'n-manual-trig': 'executable', 'n-db-trig': 'trigger-registration',
  'n-http': 'executable', 'n-send-email': 'partial', 'n-sheets': 'partial', 'n-telegram-msg': 'partial', 'n-discord': 'partial', 'n-slack': 'partial',
  'n-db-ops': 'partial', 'n-if': 'executable', 'n-switch': 'executable', 'n-merge': 'executable', 'n-loop': 'partial', 'n-filter': 'executable',
  'n-wait': 'executable', 'n-router': 'partial', 'n-ai-agent': 'partial', 'n-llm': 'partial', 'n-chat-model': 'partial', 'n-memory': 'partial',
  'n-ai-tools': 'partial', 'n-embeddings': 'partial', 'n-vector': 'partial', 'n-structured': 'executable', 'n-transform-json': 'executable',
  'n-code-js': 'partial', 'n-date': 'executable', 'n-custom': 'metadata-only',
};
const LABELS: Record<NodeExecutionCapability, string> = {
  executable: 'Fully executable', partial: 'Partially executable — configuration or adapter required',
  'trigger-registration': 'Trigger registration only — no polling or listener implemented', 'metadata-only': 'Metadata only — not executable',
};
export const NODE_DEFINITIONS: NodeDefinition[] = (library as any[]).map((n) => {
  const executionCapability = CAPABILITIES[n.id] ?? 'metadata-only';
  return { ...n, version: '1.0.0', type: n.id, handler: HANDLERS[n.id] ?? 'metadata-only', executionCapability,
    executable: executionCapability === 'executable', partiallyExecutable: executionCapability === 'partial', capabilityLabel: LABELS[executionCapability] };
});
export const NODE_BY_TYPE = new Map(NODE_DEFINITIONS.map((n) => [n.type, n]));
export const TRIGGER_TYPES = new Set(['n-webhook','n-schedule','n-gmail-trig','n-telegram-trig','n-form-trig','n-manual-trig','n-db-trig']);
export const NODE_CATEGORIES = [...new Set(NODE_DEFINITIONS.map(n => n.category))].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1), count: NODE_DEFINITIONS.filter(n => n.category === id).length }));
