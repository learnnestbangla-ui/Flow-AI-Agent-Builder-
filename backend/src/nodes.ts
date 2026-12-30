import library from './nodeLibrary.json' with { type: 'json' };

export interface NodeDefinition {
  type: string; name: string; subtitle: string; category: string; iconKey: string;
  color: string; bg: string; description: string; inputs: string[]; outputs: string[];
  configFields: { key: string; label: string; type: string; defaultValue: string; options?: string[] }[];
  favorite?: boolean; recent?: boolean; custom?: boolean; version: string;
  executable: boolean; handler: string;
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
  'n-date': 'date', 'n-custom': 'custom-passthrough',
  // Gap-closure nodes
  'n-mcp-tool': 'mcp-tool', 'n-connector': 'connector', 'n-custom-api': 'custom-api', 'n-vector-search': 'vector-search',
};
export const NODE_DEFINITIONS: NodeDefinition[] = (library as any[]).map((n) => ({
  ...n, version: '1.0.0', type: n.id, handler: HANDLERS[n.id] ?? 'metadata-only',
  executable: Boolean(HANDLERS[n.id]),
}));
export const NODE_BY_TYPE = new Map(NODE_DEFINITIONS.map((n) => [n.type, n]));
export const TRIGGER_TYPES = new Set(['n-webhook','n-schedule','n-gmail-trig','n-telegram-trig','n-form-trig','n-manual-trig','n-db-trig']);
export const NODE_CATEGORIES = [...new Set(NODE_DEFINITIONS.map(n => n.category))].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1), count: NODE_DEFINITIONS.filter(n => n.category === id).length }));
