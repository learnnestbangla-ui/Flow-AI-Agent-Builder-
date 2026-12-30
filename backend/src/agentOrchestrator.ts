/**
 * AI Agent <-> MCP orchestration.
 *
 * The agent:
 *  1. Retrieves its approved MCP tools (agentToolPermissions).
 *  2. Presents those tools to the selected AI model (provider-specific format).
 *  3. Receives structured tool-call requests.
 *  4. Validates requested tool names (unapproved tools are rejected).
 *  5. Validates tool arguments against JSON schemas.
 *  6. Checks agent-specific permissions.
 *  7. Requests approval for sensitive operations.
 *  8. Executes approved MCP tools.
 *  9. Returns tool results to the AI model.
 * 10. Continues the reasoning/tool-call cycle when appropriate.
 * 11. Stops after a configurable maximum number of tool calls.
 * 12. Returns the final AI response.
 *
 * Provider-specific tool-call adapters: OpenAI, Gemini, Anthropic.
 * Execution history is recorded for every tool call.
 *
 * The Agent Test / Execute endpoints route through this orchestrator and do
 * NOT silently bypass the MCP permission system. Demo responses are labelled.
 */
import { config } from './config.js';
import { providerForModel } from './ai.js';
import { validateToolArgs } from './mcp.js';

export interface AgentToolDef {
  /** Namespaced tool id, e.g. "mcp:<serverId>:<toolName>" or "connector:<id>:<action>" */
  id: string;
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  requiresApproval: boolean;
}

export interface ToolCallRequest { id: string; name: string; arguments: Record<string, unknown>; }
export interface ToolCallResult { toolCallId: string; name: string; result?: unknown; error?: string; }

export interface OrchestratorDeps {
  /** Approved tools for this agent (already permission-filtered). */
  getApprovedTools: () => Promise<AgentToolDef[]>;
  /** Execute a tool by namespaced id. Must enforce permissions server-side. */
  executeTool: (toolId: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Request human approval for a sensitive tool. Returns true if approved. */
  requestApproval?: (tool: AgentToolDef, args: Record<string, unknown>) => Promise<boolean>;
  /** Record execution history for every tool call. */
  recordHistory?: (entry: Record<string, unknown>) => Promise<void>;
}

export interface OrchestrationResult {
  text: string;
  provider: string;
  model: string;
  mode: 'live' | 'demo';
  toolCalls: { name: string; arguments: Record<string, unknown>; result?: unknown; error?: string; approved?: boolean }[];
  stoppedReason: string;
}

// ---------- Provider tool-call adapters ----------

function openAiTools(tools: AgentToolDef[]) {
  return tools.map(t => ({
    type: 'function',
    function: { name: t.name, description: t.description ?? '', parameters: t.inputSchema ?? { type: 'object', properties: {} } },
  }));
}
function geminiTools(tools: AgentToolDef[]) {
  return [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description ?? '', parameters: t.inputSchema ?? { type: 'object', properties: {} } })) }];
}
function anthropicTools(tools: AgentToolDef[]) {
  return tools.map(t => ({ name: t.name, description: t.description ?? '', input_schema: t.inputSchema ?? { type: 'object', properties: {} } }));
}

async function postJson(url: string, body: unknown, headers: Record<string, string>, timeoutMs = 30_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Provider HTTP ${r.status}: ${data?.error?.message ?? r.statusText}`);
    return data;
  } finally { clearTimeout(t); }
}

/**
 * Run one model turn. Returns either a final text or tool-call requests.
 * Provider-specific request/response shapes are handled here — providers do
 * NOT share an identical tool-call format.
 */
async function modelTurn(opts: {
  provider: 'openai' | 'gemini' | 'anthropic';
  model: string;
  system?: string;
  messages: { role: string; content: string }[];
  toolResults: ToolCallResult[];
  tools: AgentToolDef[];
  temperature: number;
  maxTokens: number;
}): Promise<{ text?: string; toolCalls?: ToolCallRequest[] }> {
  const { provider, model, system, messages, toolResults, tools, temperature, maxTokens } = opts;
  if (provider === 'openai') {
    const msgs: any[] = [...(system ? [{ role: 'system', content: system }] : []), ...messages];
    for (const tr of toolResults) msgs.push({ role: 'tool', tool_call_id: tr.toolCallId, content: JSON.stringify(tr.result ?? tr.error ?? '') });
    const d = await postJson('https://api.openai.com/v1/chat/completions', {
      model: model && /gpt/i.test(model) ? model : 'gpt-4o-mini', temperature, max_tokens: maxTokens,
      messages: msgs, tools: openAiTools(tools), tool_choice: 'auto',
    }, { authorization: `Bearer ${process.env.OPENAI_API_KEY}` });
    const msg = d.choices?.[0]?.message ?? {};
    const calls = (msg.tool_calls ?? []).map((c: any) => ({ id: c.id, name: c.function?.name, arguments: safeParse(c.function?.arguments) }));
    return { text: msg.content ?? undefined, toolCalls: calls.length ? calls : undefined };
  }
  if (provider === 'gemini') {
    const contents: any[] = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    for (const tr of toolResults) contents.push({ role: 'user', parts: [{ functionResponse: { name: tr.name, response: { result: tr.result ?? tr.error ?? '' } } }] });
    const d = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
      contents, systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      tools: geminiTools(tools), generationConfig: { temperature, maxOutputTokens: maxTokens },
    }, {});
    const parts = d.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.filter((p: any) => p.functionCall).map((p: any, i: number) => ({ id: `gemini-${i}`, name: p.functionCall.name, arguments: p.functionCall.args ?? {} }));
    const text = parts.map((p: any) => p.text ?? '').join('');
    return { text: text || undefined, toolCalls: calls.length ? calls : undefined };
  }
  // anthropic
  const msgs: any[] = messages.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  for (const tr of toolResults) msgs.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: tr.toolCallId, content: JSON.stringify(tr.result ?? tr.error ?? '') }] });
  const d = await postJson('https://api.anthropic.com/v1/messages', {
    model: 'claude-3-5-sonnet-latest', max_tokens: maxTokens, temperature, system: system ?? '',
    messages: msgs, tools: anthropicTools(tools),
  }, { 'x-api-key': process.env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01' });
  const blocks = d.content ?? [];
  const calls = blocks.filter((b: any) => b.type === 'tool_use').map((b: any) => ({ id: b.id, name: b.name, arguments: b.input ?? {} }));
  const text = blocks.map((b: any) => b.text ?? '').join('');
  return { text: text || undefined, toolCalls: calls.length ? calls : undefined };
}

function safeParse(s: unknown): Record<string, unknown> {
  if (typeof s === 'object' && s) return s as Record<string, unknown>;
  try { const v = JSON.parse(String(s ?? '{}')); return typeof v === 'object' && v ? v : {}; } catch { return {}; }
}

function hasLiveKey(provider: string): boolean {
  if (provider === 'openai') return Boolean(process.env.OPENAI_API_KEY);
  if (provider === 'gemini') return Boolean(process.env.GEMINI_API_KEY);
  if (provider === 'anthropic') return Boolean(process.env.ANTHROPIC_API_KEY);
  return false;
}

/**
 * Full orchestration loop. Enforces:
 *  - only approved tools are presented to the model
 *  - requested tool names are validated against the approved set
 *  - arguments are validated against JSON schemas
 *  - sensitive tools require approval
 *  - max tool-call cap
 *  - execution history for every call
 */
export async function orchestrateAgent(opts: {
  agentId: string;
  agentName: string;
  model: string;
  systemPrompt?: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
  maxToolCalls?: number;
  deps: OrchestratorDeps;
}): Promise<OrchestrationResult> {
  const provider = providerForModel(opts.model);
  const maxToolCalls = Math.min(Math.max(opts.maxToolCalls ?? 8, 0), 25);
  const approved = await opts.deps.getApprovedTools();
  const byName = new Map(approved.map(t => [t.name, t]));
  const history: OrchestrationResult['toolCalls'] = [];
  const messages = [{ role: 'user', content: opts.prompt }];

  // Demo / no live key: honest labelled response, no tool execution.
  if (provider === 'demo' || !hasLiveKey(provider)) {
    return {
      text: `[${opts.agentName} · ${opts.model}] Demo mode: no live AI provider key is configured, so no model tool-calling was performed. ${approved.length} approved tool(s) are registered for this agent (${approved.map(t => t.name).join(', ') || 'none'}). Configure OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY for live orchestration.`,
      provider: provider === 'demo' ? 'demo' : provider, model: opts.model, mode: 'demo',
      toolCalls: history, stoppedReason: 'demo-no-live-provider',
    };
  }

  let toolResults: ToolCallResult[] = [];
  let finalText = '';
  let stoppedReason = 'completed';
  for (let turn = 0; turn <= maxToolCalls; turn++) {
    const res = await modelTurn({
      provider: provider as 'openai' | 'gemini' | 'anthropic', model: opts.model, system: opts.systemPrompt,
      messages, toolResults, tools: approved, temperature: opts.temperature ?? 0.4, maxTokens: opts.maxTokens ?? 2048,
    });
    if (!res.toolCalls?.length) { finalText = res.text ?? ''; break; }
    if (history.length >= maxToolCalls) { stoppedReason = 'max-tool-calls-reached'; finalText = res.text ?? ''; break; }
    toolResults = [];
    for (const call of res.toolCalls) {
      const tool = byName.get(call.name);
      if (!tool) {
        // Unapproved tool: reject, never execute.
        const err = `Tool "${call.name}" is not approved for this agent.`;
        history.push({ name: call.name, arguments: call.arguments, error: err, approved: false });
        toolResults.push({ toolCallId: call.id, name: call.name, error: err });
        await opts.deps.recordHistory?.({ agentId: opts.agentId, tool: call.name, status: 'rejected-unapproved', at: new Date().toISOString() });
        continue;
      }
      const argErrs = validateToolArgs(tool.inputSchema, call.arguments);
      if (argErrs.length) {
        const err = `Argument validation failed: ${argErrs.join(' ')}`;
        history.push({ name: call.name, arguments: call.arguments, error: err, approved: true });
        toolResults.push({ toolCallId: call.id, name: call.name, error: err });
        await opts.deps.recordHistory?.({ agentId: opts.agentId, tool: call.name, status: 'validation-error', error: err, at: new Date().toISOString() });
        continue;
      }
      let approvedCall = true;
      if (tool.requiresApproval) {
        approvedCall = opts.deps.requestApproval ? await opts.deps.requestApproval(tool, call.arguments) : false;
        if (!approvedCall) {
          history.push({ name: call.name, arguments: call.arguments, error: 'Approval denied or unavailable.', approved: false });
          toolResults.push({ toolCallId: call.id, name: call.name, error: 'Approval denied.' });
          await opts.deps.recordHistory?.({ agentId: opts.agentId, tool: call.name, status: 'approval-denied', at: new Date().toISOString() });
          continue;
        }
      }
      try {
        const result = await opts.deps.executeTool(tool.id, call.arguments);
        history.push({ name: call.name, arguments: call.arguments, result, approved: approvedCall });
        toolResults.push({ toolCallId: call.id, name: call.name, result });
        await opts.deps.recordHistory?.({ agentId: opts.agentId, tool: call.name, status: 'success', at: new Date().toISOString() });
      } catch (e: any) {
        history.push({ name: call.name, arguments: call.arguments, error: e.message, approved: approvedCall });
        toolResults.push({ toolCallId: call.id, name: call.name, error: e.message });
        await opts.deps.recordHistory?.({ agentId: opts.agentId, tool: call.name, status: 'error', error: e.message, at: new Date().toISOString() });
      }
    }
    messages.push({ role: 'assistant', content: res.text ?? '' });
  }
  return { text: finalText, provider, model: opts.model, mode: 'live', toolCalls: history, stoppedReason };
}

export { hasLiveKey };
