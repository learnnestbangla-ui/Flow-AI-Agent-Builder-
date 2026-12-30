import React, { useCallback, useEffect, useState } from 'react';
import {
  Plug, Plus, RefreshCw, Trash2, Power, PowerOff, Search, ShieldAlert,
  KeyRound, ChevronDown, ChevronRight, Loader2, Wifi, WifiOff, Terminal,
} from 'lucide-react';
import type { AgentItem } from '../types/flowpro';
import {
  listMcpServers, createMcpServer, updateMcpServer, deleteMcpServer,
  connectMcpServer, disconnectMcpServer, reconnectMcpServer, testMcpServer,
  listMcpTools, listMcpResources, listMcpPrompts, patchMcpTool, callMcpTool,
  listMcpExecutions, listAgentToolPermissions, grantAgentTool, revokeAgentTool,
  type McpServerItem, type McpToolItem,
} from '../services/api';

interface McpServerPageProps {
  agents: AgentItem[];
  onToast?: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type AuthType = 'none' | 'bearer' | 'custom-headers' | 'oauth' | 'env';

const AUTH_LABELS: Record<AuthType, string> = {
  none: 'No Authentication',
  bearer: 'Bearer Token',
  'custom-headers': 'Custom Authorization Headers',
  oauth: 'OAuth Connection',
  env: 'Environment Variable',
};

const STATUS_STYLE: Record<string, string> = {
  connected: 'bg-[#E5F8EE] text-[#1F7A4D] dark:bg-[#173B2B] dark:text-[#7CE0AE]',
  connecting: 'bg-[#FEF6E0] text-[#8A6116] dark:bg-[#3B3118] dark:text-[#FBD97B]',
  error: 'bg-[#FDE8E8] text-[#A33A3A] dark:bg-[#3B1F22] dark:text-[#FCA5A5]',
  disconnected: 'bg-[#EFEFF5] text-[#5F5C6E] dark:bg-[#2E2A45] dark:text-[#CFC8EA]',
};

const EMPTY_FORM = {
  name: '', description: '', transport: 'streamable-http' as 'streamable-http' | 'stdio',
  url: '', command: '', args: '', authType: 'none' as AuthType,
  token: '', headerName: 'authorization', headerValue: '', envVar: '', oauthConnectionId: '',
};

function buildAuth(f: typeof EMPTY_FORM): { type: AuthType; token?: string; headers?: Record<string, string>; envVar?: string; oauthConnectionId?: string } {
  switch (f.authType) {
    case 'bearer': return { type: 'bearer', token: f.token };
    case 'custom-headers': return { type: 'custom-headers', headers: { [f.headerName]: f.headerValue } };
    case 'env': return { type: 'env', envVar: f.envVar };
    case 'oauth': return { type: 'oauth', oauthConnectionId: f.oauthConnectionId };
    default: return { type: 'none' };
  }
}

export function McpServerPage({ agents, onToast }: McpServerPageProps) {
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [toolsByServer, setToolsByServer] = useState<Record<string, McpToolItem[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [resources, setResources] = useState<Record<string, any[]>>({});
  const [prompts, setPrompts] = useState<Record<string, any[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [permsByAgent, setPermsByAgent] = useState<Record<string, any[]>>({});
  const [history, setHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await listMcpServers();
      setServers(list);
      const toolEntries = await Promise.all(list.map(async (s) => [s.id, await listMcpTools(s.id).catch(() => [])] as const));
      setToolsByServer(Object.fromEntries(toolEntries));
      setHistory(await listMcpExecutions().catch(() => []));
    } catch (e) {
      onToast?.((e as Error).message || 'MCP service unreachable', 'error');
    }
  }, [onToast]);

  useEffect(() => { void load(); }, [load]);

  const set = (k: keyof typeof EMPTY_FORM, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async () => {
    setFormError(null);
    const payload: any = {
      name: form.name, description: form.description, transport: form.transport,
      auth: buildAuth(form),
    };
    if (form.transport === 'streamable-http') payload.url = form.url;
    else { payload.command = form.command; payload.args = form.args ? form.args.split(/\s+/) : []; }
    try {
      if (editing) { await updateMcpServer(editing, payload); onToast?.('MCP server updated', 'success'); }
      else { await createMcpServer(payload); onToast?.('MCP server added', 'success'); }
      setForm(EMPTY_FORM); setEditing(null); setShowForm(false);
      await load();
    } catch (e) { setFormError((e as Error).message); }
  };

  const startEdit = (s: McpServerItem) => {
    setEditing(s.id);
    setForm({
      ...EMPTY_FORM, name: s.name, description: s.description ?? '', transport: s.transport,
      url: s.url ?? '', command: s.command ?? '', args: (s.args ?? []).join(' '),
      authType: (s.auth?.type as AuthType) ?? 'none',
    });
    setShowForm(true);
  };

  const act = async (id: string, kind: string, fn: () => Promise<unknown>) => {
    setBusy(`${kind}:${id}`);
    try { await fn(); await load(); }
    catch (e) { onToast?.((e as Error).message, 'error'); await load(); }
    finally { setBusy(null); }
  };

  const discoverExtras = async (id: string) => {
    setBusy(`discover:${id}`);
    try {
      const [r, p] = await Promise.all([listMcpResources(id).catch(() => []), listMcpPrompts(id).catch(() => [])]);
      setResources((prev) => ({ ...prev, [id]: Array.isArray(r) ? r : [] }));
      setPrompts((prev) => ({ ...prev, [id]: Array.isArray(p) ? p : [] }));
      onToast?.('Capabilities refreshed', 'success');
    } catch (e) { onToast?.((e as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const toggleTool = async (t: McpToolItem, patch: { enabled?: boolean; requiresApproval?: boolean }) => {
    try { await patchMcpTool(t.id, patch); await load(); }
    catch (e) { onToast?.((e as Error).message, 'error'); }
  };

  const toggleAgentTool = async (agentId: string, tool: McpToolItem) => {
    const existing = (permsByAgent[agentId] ?? []).find((p) => p.toolId === tool.id);
    try {
      if (existing) { await revokeAgentTool(agentId, existing.id); setPermsByAgent((prev) => ({ ...prev, [agentId]: (prev[agentId] ?? []).filter((p) => p.id !== existing.id) })); }
      else {
        const perm = await grantAgentTool(agentId, { toolId: tool.id, enabled: true, requiresApproval: tool.requiresApproval });
        setPermsByAgent((prev) => ({ ...prev, [agentId]: [...(prev[agentId] ?? []), perm] }));
      }
    } catch (e) { onToast?.((e as Error).message, 'error'); }
  };

  useEffect(() => {
    if (!agents.length) return;
    void Promise.all(agents.map(async (a) => [a.id, await listAgentToolPermissions(a.id).catch(() => [])] as const))
      .then((entries) => setPermsByAgent(Object.fromEntries(entries)));
  }, [agents]);

  const filtered = servers.filter((s) => {
    const q = query.trim().toLowerCase();
    return !q || s.name.toLowerCase().includes(q) || (s.url ?? '').toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      <section className="clay-banner p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="clay-icon-tile w-12 h-12 sm:w-14 sm:h-14 bg-white/85 dark:bg-[#2E2552] text-[#8950F5] flex items-center justify-center shrink-0">
            <Plug size={26} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl lg:text-[26px] font-extrabold text-[#24232B] dark:text-white tracking-tight">MCP Servers</h1>
            <p className="text-xs sm:text-sm text-[#5F5C6E] dark:text-[#CFC8EA] mt-0.5">
              {servers.length} server{servers.length === 1 ? '' : 's'} ·{' '}
              {Object.values(toolsByServer).reduce((a, b) => a + b.length, 0)} discovered tools · credentials encrypted at rest
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-center">
          <button type="button" onClick={() => setShowHistory((v) => !v)} className="clay-btn-secondary px-4 py-2.5 text-sm font-bold flex items-center gap-2 cursor-pointer">
            <RefreshCw size={15} className={showHistory ? 'rotate-180' : ''} /> Tool History
          </button>
          <button
            type="button"
            onClick={() => { setShowForm((v) => !v); setEditing(null); setForm(EMPTY_FORM); setFormError(null); }}
            className="clay-btn-primary px-5 py-2.5 text-sm font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Plus size={17} /> Add Server
          </button>
        </div>
      </section>

      {showForm && (
        <section className="clay-card p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-extrabold text-[#24232B] dark:text-white">{editing ? 'Edit MCP Server' : 'Add MCP Server'}</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Name</span>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Docs MCP" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm" />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Transport</span>
              <select value={form.transport} onChange={(e) => set('transport', e.target.value)} className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm">
                <option value="streamable-http">Streamable HTTP</option>
                <option value="stdio">Stdio (local, requires MCP_ALLOW_STDIO)</option>
              </select>
            </label>
            {form.transport === 'streamable-http' ? (
              <label className="block sm:col-span-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Endpoint URL</span>
                <input value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://mcp.example.com/mcp" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
              </label>
            ) : (
              <>
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Command</span>
                  <input value={form.command} onChange={(e) => set('command', e.target.value)} placeholder="npx" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Arguments (space separated)</span>
                  <input value={form.args} onChange={(e) => set('args', e.target.value)} placeholder="-y @mcp/server-fs" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
                </label>
              </>
            )}
            <label className="block sm:col-span-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Description</span>
              <input value={form.description} onChange={(e) => set('description', e.target.value)} className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm" />
            </label>
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Authentication</span>
              <select value={form.authType} onChange={(e) => set('authType', e.target.value)} className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm">
                {(Object.keys(AUTH_LABELS) as AuthType[]).map((t) => <option key={t} value={t}>{AUTH_LABELS[t]}</option>)}
              </select>
            </label>
            {form.authType === 'bearer' && (
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Bearer Token</span>
                <input type="password" value={form.token} onChange={(e) => set('token', e.target.value)} placeholder="••••••••" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
              </label>
            )}
            {form.authType === 'custom-headers' && (
              <>
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Header Name</span>
                  <input value={form.headerName} onChange={(e) => set('headerName', e.target.value)} className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
                </label>
                <label className="block">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Header Value</span>
                  <input type="password" value={form.headerValue} onChange={(e) => set('headerValue', e.target.value)} className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
                </label>
              </>
            )}
            {form.authType === 'env' && (
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">Environment Variable Name</span>
                <input value={form.envVar} onChange={(e) => set('envVar', e.target.value)} placeholder="MCP_TOKEN" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
              </label>
            )}
            {form.authType === 'oauth' && (
              <label className="block">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#8B8798]">OAuth Connection ID</span>
                <input value={form.oauthConnectionId} onChange={(e) => set('oauthConnectionId', e.target.value)} placeholder="oauth-1a2b3c4d" className="clay-input mt-1 w-full px-3.5 py-2.5 text-sm font-mono" />
              </label>
            )}
          </div>
          <p className="text-[11px] text-[#8B8798] flex items-center gap-1.5">
            <KeyRound size={13} /> Secrets are encrypted with AES-256-GCM and are never returned to the browser — only a masked preview is shown.
          </p>
          {formError && <p className="text-xs font-bold text-[#A33A3A] dark:text-[#FCA5A5]">{formError}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={submit} className="clay-btn-primary px-5 py-2.5 text-sm font-bold cursor-pointer">{editing ? 'Save Changes' : 'Create Server'}</button>
            <button type="button" onClick={() => { setShowForm(false); setEditing(null); setForm(EMPTY_FORM); }} className="clay-btn-secondary px-5 py-2.5 text-sm font-bold cursor-pointer">Cancel</button>
          </div>
        </section>
      )}

      {showHistory && (
        <section className="clay-card p-5">
          <h2 className="text-sm font-extrabold text-[#24232B] dark:text-white mb-3">Tool Execution History</h2>
          {!history.length ? (
            <p className="text-xs text-[#8B8798]">No MCP tool executions recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-auto">
              {history.slice(0, 30).map((h) => (
                <div key={h.id} className="flex items-center justify-between gap-3 clay-card-sm px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#24232B] dark:text-white truncate">{h.toolName}</p>
                    <p className="text-[11px] text-[#8B8798] truncate">{h.serverId}{h.agentId ? ` · agent ${h.agentId}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${h.status === 'success' ? 'bg-[#E5F8EE] text-[#1F7A4D]' : h.status === 'rejected-unapproved' ? 'bg-[#FDECEC] text-[#A33A3A]' : 'bg-[#FEF6E0] text-[#8A6116]'}`}>{h.status}</span>
                    {typeof h.durationMs === 'number' && <span className="text-[11px] text-[#8B8798]">{h.durationMs}ms</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8B8798]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search servers" className="clay-input w-full pl-10 pr-3.5 py-2.5 text-sm" />
        </div>
      </div>

      {!filtered.length ? (
        <section className="clay-card p-10 text-center">
          <div className="clay-icon-tile w-14 h-14 mx-auto mb-4 bg-white/85 dark:bg-[#2E2552] text-[#8950F5] flex items-center justify-center"><Plug size={26} /></div>
          <h3 className="text-base font-extrabold text-[#24232B] dark:text-white">No MCP servers yet</h3>
          <p className="text-xs text-[#5F5C6E] dark:text-[#CFC8EA] mt-1">Add a Streamable HTTP endpoint to discover its tools, resources and prompts.</p>
        </section>
      ) : (
        <div className="grid gap-4">
          {filtered.map((s) => {
            const tools = toolsByServer[s.id] ?? [];
            const isOpen = expanded === s.id;
            return (
              <article key={s.id} className="clay-card p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="clay-icon-tile w-11 h-11 bg-white/85 dark:bg-[#2E2552] text-[#8950F5] flex items-center justify-center shrink-0">
                      {s.transport === 'stdio' ? <Terminal size={20} /> : <Wifi size={20} />}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-[#24232B] dark:text-white truncate">{s.name}</h3>
                      <p className="text-[11px] text-[#8B8798] truncate">{s.url ?? s.command ?? '—'}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${STATUS_STYLE[s.status] ?? STATUS_STYLE.disconnected}`}>{s.status}</span>
                    <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-[#F0E9FF] text-[#6B3FCB] dark:bg-[#2E2552] dark:text-[#C9B6F5]">
                      {AUTH_LABELS[(s.auth?.type as AuthType) ?? 'none']}{s.auth?.configured ? ' · set' : ''}
                    </span>
                  </div>
                </div>

                {s.lastError && (
                  <p className="text-[11px] font-bold text-[#A33A3A] dark:text-[#FCA5A5] flex items-start gap-1.5">
                    <ShieldAlert size={14} className="mt-0.5 shrink-0" /> {s.lastError}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy === `connect:${s.id}`} onClick={() => act(s.id, 'connect', () => connectMcpServer(s.id))} className="clay-btn-primary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                    {busy === `connect:${s.id}` ? <Loader2 size={14} className="animate-spin" /> : <Power size={14} />} Connect
                  </button>
                  <button type="button" onClick={() => act(s.id, 'reconnect', () => reconnectMcpServer(s.id))} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <RefreshCw size={14} /> Reconnect
                  </button>
                  <button type="button" onClick={() => act(s.id, 'test', () => testMcpServer(s.id))} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold cursor-pointer">Test Connection</button>
                  <button type="button" onClick={() => act(s.id, 'disconnect', () => disconnectMcpServer(s.id))} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <PowerOff size={14} /> Disconnect
                  </button>
                  <button type="button" onClick={() => void discoverExtras(s.id)} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold cursor-pointer">Refresh Capabilities</button>
                  <button type="button" onClick={() => startEdit(s)} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold cursor-pointer">Edit</button>
                  <button type="button" onClick={() => { if (confirm(`Delete ${s.name}?`)) void act(s.id, 'delete', () => deleteMcpServer(s.id)); }} className="clay-btn-secondary px-3 py-2 text-xs font-bold text-[#A33A3A] flex items-center gap-1.5 cursor-pointer">
                    <Trash2 size={14} /> Delete
                  </button>
                </div>

                <button type="button" onClick={() => setExpanded(isOpen ? null : s.id)} className="flex items-center gap-1.5 text-xs font-extrabold text-[#6B3FCB] dark:text-[#C9B6F5] cursor-pointer">
                  {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />} {tools.length} tool(s)
                  {(resources[s.id]?.length || prompts[s.id]?.length) ? ` · ${resources[s.id]?.length ?? 0} resources · ${prompts[s.id]?.length ?? 0} prompts` : ''}
                </button>

                {isOpen && (
                  <div className="space-y-3 pt-1">
                    {!tools.length ? (
                      <p className="text-[11px] text-[#8B8798]">No tools discovered. Connect to the server first — tools appear only after a successful MCP handshake.</p>
                    ) : tools.map((t) => (
                      <div key={t.id} className="clay-card-sm p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-[#24232B] dark:text-white truncate">{t.name}</p>
                            {t.description && <p className="text-[11px] text-[#8B8798] line-clamp-2">{t.description}</p>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#5F5C6E] dark:text-[#CFC8EA] cursor-pointer">
                              <input type="checkbox" checked={t.enabled} onChange={(e) => void toggleTool(t, { enabled: e.target.checked })} className="accent-[#8950F5]" /> Enabled
                            </label>
                            <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#8A6116] dark:text-[#FBD97B] cursor-pointer">
                              <input type="checkbox" checked={t.requiresApproval} onChange={(e) => void toggleTool(t, { requiresApproval: e.target.checked })} className="accent-[#F5A623]" /> Approval
                            </label>
                            <button type="button" onClick={() => act(s.id, `call:${t.id}`, () => callMcpTool(s.id, t.name, {}))} className="clay-btn-secondary px-2.5 py-1.5 text-[11px] font-bold cursor-pointer">Run</button>
                          </div>
                        </div>
                        {t.inputSchema && (
                          <details className="text-[11px]">
                            <summary className="cursor-pointer font-bold text-[#8B8798]">Input schema</summary>
                            <pre className="mt-1 p-2.5 rounded-xl bg-[#F4F3F9] dark:bg-[#241F3D] text-[10px] overflow-auto max-h-40">{JSON.stringify(t.inputSchema, null, 2)}</pre>
                          </details>
                        )}
                        {agents.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            <span className="text-[10px] font-extrabold uppercase text-[#8B8798] self-center mr-1">Assign to agents:</span>
                            {agents.map((a) => {
                              const granted = (permsByAgent[a.id] ?? []).some((p) => p.toolId === t.id);
                              return (
                                <button key={a.id} type="button" onClick={() => void toggleAgentTool(a.id, t)}
                                  className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold cursor-pointer transition ${granted ? 'bg-[#E5F8EE] text-[#1F7A4D] dark:bg-[#173B2B] dark:text-[#7CE0AE]' : 'bg-[#EFEFF5] text-[#5F5C6E] dark:bg-[#2E2A45] dark:text-[#CFC8EA]'}`}>
                                  {granted ? '✓ ' : '+ '}{a.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}

                    {(resources[s.id]?.length ?? 0) > 0 && (
                      <div>
                        <p className="text-[10px] font-extrabold uppercase text-[#8B8798] mb-1.5">Resources</p>
                        <div className="flex flex-wrap gap-1.5">
                          {resources[s.id]!.map((r: any, i: number) => (
                            <span key={i} className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#EBF3FE] text-[#2F6BBE] dark:bg-[#22304F] dark:text-[#9EC5F5]">{r.name ?? r.uri}</span>
                          ))}
                        </div>
                      </div>
                    )}
                    {(prompts[s.id]?.length ?? 0) > 0 && (
                      <div>
                        <p className="text-[10px] font-extrabold uppercase text-[#8B8798] mb-1.5">Prompts</p>
                        <div className="flex flex-wrap gap-1.5">
                          {prompts[s.id]!.map((p: any, i: number) => (
                            <span key={i} className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#F0E9FF] text-[#6B3FCB] dark:bg-[#2E2552] dark:text-[#C9B6F5]">{p.name}</span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <p className="text-[11px] text-[#8B8798]">
        Stdio transport is only available when the backend is started with <code className="font-mono">MCP_ALLOW_STDIO=true</code> — an explicit
        opt-in for trusted local environments. AI agents may invoke only tools granted through their permission list, and tools marked
        “Approval” require a one-time human approval token.
      </p>
    </div>
  );
}
