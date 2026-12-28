import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Download,
  FileText,
  Network,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AgentItem, ModalType } from '../types/flowpro';
import * as api from '../services/api';
import { ClaySegmented, ClayToggle } from '../components/ui/ClayPrimitives';
import { ClayRobotIllustration, ServiceIcon } from '../components/ui/ServiceIcon';

interface AIAgentBuilderPageProps {
  agents: AgentItem[];
  onUpdateAgent: (updated: AgentItem) => void;
  onOpenModal: (m: ModalType) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

type AgentTab = 'basic' | 'advanced' | 'memory' | 'tools' | 'knowledge' | 'testing';

export function AIAgentBuilderPage({
  agents,
  onUpdateAgent,
  onOpenModal,
  onToast,
}: AIAgentBuilderPageProps) {
  const [selectedId, setSelectedId] = useState<string>(agents[0]?.id ?? '');
  const [tab, setTab] = useState<AgentTab>('basic');
  const [showMultiAgent, setShowMultiAgent] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([
    {
      role: 'assistant',
      text: 'Testing playground. Responses are labelled with their provider mode; demo replies are not treated as live AI results.',
    },
  ]);
  const [knowledgeDocuments, setKnowledgeDocuments] = useState<any[]>([]);
  const [knowledgeError, setKnowledgeError] = useState('');
  const [knowledgeBusy, setKnowledgeBusy] = useState(false);

  const agent = agents.find((a) => a.id === selectedId) ?? agents[0];
  useEffect(() => { if (!selectedId && agents[0]) setSelectedId(agents[0].id); }, [agents, selectedId]);
  useEffect(() => {
    if (!agent?.id) { setKnowledgeDocuments([]); return; }
    void api.listKnowledgeDocuments().then(setKnowledgeDocuments).catch((error: Error) => setKnowledgeError(error.message));
  }, [agent?.id]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || !agent) return;
    const prompt = chatInput.trim();
    setChatMessages((prev) => [...prev, { role: 'user', text: prompt }]);
    setChatInput('');
    api.testAgent(agent.id, prompt)
      .then((res) => setChatMessages((prev) => [...prev, { role: 'assistant', text: res.mode === 'demo' ? `${res.reply} [demo mode]` : res.reply }]))
      .catch((error: Error) => setChatMessages((prev) => [...prev, { role: 'assistant', text: `Unable to run this agent: ${error.message}` }]));
  };

  const handleKnowledgeFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !agent) return;
    setKnowledgeBusy(true); setKnowledgeError('');
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] ?? ''); reader.onerror = () => reject(new Error('Could not read the selected file.')); reader.readAsDataURL(file);
      });
      const result = await api.indexKnowledgeDocument({ name: file.name, fileName: file.name, mimeType: file.type || 'application/octet-stream', data });
      const document = result.document;
      const source = { id: document.id, name: document.name, type: file.name.split('.').pop()?.toUpperCase() ?? 'FILE', size: `${Math.max(1, Math.round(file.size / 1024))} KB` };
      onUpdateAgent({ ...agent, knowledgeSources: [...(agent.knowledgeSources ?? []).filter((item) => item.id !== source.id), source] });
      setKnowledgeDocuments((prev) => [document, ...prev.filter((item) => item.id !== document.id)]);
      onToast(`Indexed ${file.name} with the configured embedding provider.`, 'success');
    } catch (error) { setKnowledgeError(error instanceof Error ? error.message : String(error)); }
    finally { setKnowledgeBusy(false); }
  };

  if (!agent) return null;

  const exportAgent = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(agent, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${agent.name.replace(/[^a-z0-9_-]/gi, '-')}.json`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    onToast(`Exported ${agent.name}.json`, 'success');
  };
  const saveAgent = async () => {
    onUpdateAgent(agent);
    try { await api.saveAgentDebounced(agent); onToast(`Saved changes to ${agent.name}`, 'success'); }
    catch (error) { onToast(error instanceof Error ? error.message : String(error), 'error'); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            AI Agent Builder
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-1">
            Configure intelligent multi-tool agents, memory windows, knowledge bases, and test prompts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowMultiAgent((v) => !v)}
            className="clay-btn-secondary px-4 py-2.5 text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Network size={16} /> {showMultiAgent ? 'Agent Studio' : 'Multi-Agent View'}
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'create-agent' })}
            className="clay-btn-primary px-5 py-2.5 text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
          >
            <Plus size={17} /> Create Agent
          </button>
        </div>
      </div>

      {showMultiAgent ? (
        <section className="clay-card p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-extrabold text-[#24232B] dark:text-white">Multi-Agent Orchestration</h2>
              <p className="text-xs text-[#757282] dark:text-[#B7B3C7]">Visual handoff chain connecting specialized FlowPro agents</p>
            </div>
            <button
              type="button"
              disabled
              title="Topology persistence is not configured"
              className="clay-btn-primary px-4 py-2 text-xs font-bold cursor-not-allowed opacity-60"
            >
              Topology preview only
            </button>
          </div>
          <div className="clay-inset p-6 sm:p-10 rounded-3xl flex flex-col lg:flex-row items-center justify-center gap-5">
            {agents.map((ag, idx) => (
              <React.Fragment key={ag.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(ag.id);
                    setShowMultiAgent(false);
                  }}
                  className="clay-card-sm p-5 w-full max-w-[260px] text-left hover:-translate-y-1 transition-transform cursor-pointer"
                >
                  <div className="flex items-center gap-3 mb-3">
                    <ClayRobotIllustration size={48} />
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-[#24232B] dark:text-white truncate">{ag.name}</p>
                      <p className="text-[11px] font-semibold text-[#8950F5]">{ag.model}</p>
                    </div>
                  </div>
                  <p className="text-xs text-[#757282] dark:text-[#B7B3C7] line-clamp-2">{ag.description}</p>
                  <p className="text-[11px] text-[#92909D] mt-3 tabular-nums">
                    {ag.tools.filter((t) => t.enabled).length} tools · {ag.runs.toLocaleString()} runs
                  </p>
                </button>
                {idx < agents.length - 1 ? (
                  <div className="w-10 h-10 rounded-full bg-[#F0E9FF] dark:bg-[#2A2147] flex items-center justify-center text-[#8950F5] shrink-0 rotate-90 lg:rotate-0">
                    <ArrowRight size={18} />
                  </div>
                ) : null}
              </React.Fragment>
            ))}
          </div>
        </section>
      ) : (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left Agents Selector */}
          <aside className="lg:col-span-4 space-y-3">
            {agents.map((ag) => {
              const active = ag.id === agent.id;
              return (
                <button
                  key={ag.id}
                  type="button"
                  onClick={() => setSelectedId(ag.id)}
                  className={`w-full text-left p-4 rounded-2xl transition-all cursor-pointer border ${
                    active
                      ? 'clay-card bg-[#F7F3FF] dark:bg-[#261E42] border-[#C9B3FC] dark:border-[#5D45A5]'
                      : 'clay-card-sm hover:-translate-y-0.5 border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3.5">
                    <ClayRobotIllustration size={48} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold text-[#24232B] dark:text-white truncate">{ag.name}</p>
                      <p className="text-[11.5px] font-semibold text-[#8950F5]">{ag.model}</p>
                      <p className="text-[11px] text-[#92909D] mt-0.5 tabular-nums">
                        {ag.runs.toLocaleString()} runs · Updated {ag.updatedAt}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })}

            <div className="clay-inset p-4 rounded-2xl flex items-center justify-between gap-2">
              <button
                type="button"
                disabled
                title="Agent JSON import is not configured"
                className="clay-btn-secondary flex-1 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-not-allowed opacity-60"
              >
                <Upload size={13} /> Import
              </button>
              <button
                type="button"
                onClick={exportAgent}
                className="clay-btn-secondary flex-1 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download size={13} /> Export
              </button>
            </div>
          </aside>

          {/* Right Agent Configurator (matching reference #4 and #7) */}
          <section className="lg:col-span-8 clay-card p-5 sm:p-7 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <ClayRobotIllustration size={66} />
                <div>
                  <h2 className="text-xl font-extrabold text-[#24232B] dark:text-white">{agent.name}</h2>
                  <p className="text-xs sm:text-sm text-[#757282] dark:text-[#B7B3C7]">
                    Build intelligent agents with powerful tools
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenModal({ type: 'delete-agent', agent })}
                aria-label={`Delete ${agent.name}`}
                className="clay-btn-secondary px-3.5 py-2 text-xs font-semibold text-[#C93B47] flex items-center gap-1.5 self-start cursor-pointer"
              >
                <Trash2 size={14} /> Delete
              </button>
            </div>

            <div className="overflow-x-auto pb-1">
              <ClaySegmented<AgentTab>
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'basic', label: 'Basic' },
                  { value: 'advanced', label: 'Advanced' },
                  { value: 'memory', label: 'Memory' },
                  { value: 'tools', label: 'Tools' },
                  { value: 'knowledge', label: 'Knowledge' },
                  { value: 'testing', label: 'Testing' },
                ]}
              />
            </div>

            {tab === 'basic' ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="cfg-agent-name" className="block text-xs font-bold mb-1.5">Agent Name</label>
                  <input
                    id="cfg-agent-name"
                    value={agent.name}
                    onChange={(e) => onUpdateAgent({ ...agent, name: e.target.value })}
                    className="clay-input w-full h-11 px-4 text-sm font-medium"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-agent-desc" className="block text-xs font-bold mb-1.5">Description</label>
                  <input
                    id="cfg-agent-desc"
                    value={agent.description}
                    onChange={(e) => onUpdateAgent({ ...agent, description: e.target.value })}
                    className="clay-input w-full h-11 px-4 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-agent-model" className="block text-xs font-bold mb-1.5">Select Model</label>
                  <select
                    id="cfg-agent-model"
                    value={agent.model}
                    onChange={(e) => onUpdateAgent({ ...agent, model: e.target.value })}
                    className="clay-input w-full h-11 px-4 text-sm font-semibold"
                  >
                    <option value="GPT-4o">GPT-4o</option>
                    <option value="Gemini 2.5 Pro">Gemini 2.5 Pro</option>
                    <option value="Claude 3.7 Sonnet">Claude 3.7 Sonnet</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="cfg-agent-prompt" className="block text-xs font-bold mb-1.5">System Instructions</label>
                  <textarea
                    id="cfg-agent-prompt"
                    rows={4}
                    value={agent.systemPrompt}
                    onChange={(e) => onUpdateAgent({ ...agent, systemPrompt: e.target.value })}
                    className="clay-input w-full p-3.5 text-sm leading-relaxed resize-none"
                  />
                </div>
              </div>
            ) : null}

            {tab === 'advanced' ? (
              <div className="space-y-5">
                <div>
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <label htmlFor="temp-slider">Temperature</label>
                    <span className="font-mono text-[#8950F5] tabular-nums">{agent.temperature.toFixed(2)}</span>
                  </div>
                  <input
                    id="temp-slider"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={agent.temperature}
                    onChange={(e) => onUpdateAgent({ ...agent, temperature: parseFloat(e.target.value) })}
                    className="clay-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <label htmlFor="tokens-slider">Maximum Tokens</label>
                    <span className="font-mono text-[#8950F5] tabular-nums">{agent.maxTokens}</span>
                  </div>
                  <input
                    id="tokens-slider"
                    type="range"
                    min="256"
                    max="8192"
                    step="256"
                    value={agent.maxTokens}
                    onChange={(e) => onUpdateAgent({ ...agent, maxTokens: parseInt(e.target.value, 10) })}
                    className="clay-slider w-full"
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold mb-1.5">Output Format</label>
                    <select
                      value={agent.outputFormat}
                      onChange={(e) =>
                        onUpdateAgent({ ...agent, outputFormat: e.target.value as AgentItem['outputFormat'] })
                      }
                      className="clay-input w-full h-11 px-3.5 text-sm"
                    >
                      <option value="text">Plain Text</option>
                      <option value="markdown">Markdown</option>
                      <option value="json">Structured JSON</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold mb-1.5">Personality Tone</label>
                    <input
                      value={agent.personality}
                      onChange={(e) => onUpdateAgent({ ...agent, personality: e.target.value })}
                      className="clay-input w-full h-11 px-3.5 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <p className="text-xs font-bold mb-2">Agent Variables</p>
                  <div className="space-y-2">
                    {agent.variables.map((v) => (
                      <div key={v.key} className="clay-inset px-3.5 py-2.5 rounded-xl flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-[#7040E8]">{`{{${v.key}}}`}</span>
                        <span className="text-[#757282] dark:text-[#B7B3C7]">{v.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {tab === 'memory' ? (
              <div className="space-y-4">
                <div className="grid sm:grid-cols-2 gap-3">
                  {(
                    [
                      { id: 'buffer', label: 'Buffer Window', desc: 'Keeps the latest N turns verbatim.' },
                      { id: 'summary', label: 'Summary Memory', desc: 'Compresses long history automatically.' },
                      { id: 'vector', label: 'Vector Store', desc: 'Semantic recall across sessions.' },
                      { id: 'none', label: 'Stateless', desc: 'Each run starts fresh with zero history.' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateAgent({ ...agent, memoryType: m.id })}
                      className={`p-4 rounded-2xl border text-left cursor-pointer transition-all ${
                        agent.memoryType === m.id
                          ? 'bg-[#F5F0FF] dark:bg-[#2A2147] border-[#8950F5]'
                          : 'clay-inset border-transparent'
                      }`}
                    >
                      <p className="text-sm font-bold text-[#24232B] dark:text-white">{m.label}</p>
                      <p className="text-xs text-[#757282] dark:text-[#B7B3C7] mt-0.5">{m.desc}</p>
                    </button>
                  ))}
                </div>
                <div>
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <label htmlFor="mem-win">Context Window (Messages)</label>
                    <span className="font-mono text-[#8950F5] tabular-nums">{agent.memoryWindow}</span>
                  </div>
                  <input
                    id="mem-win"
                    type="range"
                    min="2"
                    max="40"
                    value={agent.memoryWindow}
                    onChange={(e) => onUpdateAgent({ ...agent, memoryWindow: parseInt(e.target.value, 10) })}
                    className="clay-slider w-full"
                  />
                </div>
              </div>
            ) : null}

            {tab === 'tools' ? (
              <div className="space-y-3">
                {agent.tools.map((tool) => (
                  <div key={tool.id} className="clay-inset p-3.5 rounded-2xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="clay-icon-tile w-10 h-10 bg-white dark:bg-[#1C1A29] flex items-center justify-center">
                        <ServiceIcon iconKey={tool.iconKey} size={20} />
                      </div>
                      <span className="text-sm font-bold text-[#24232B] dark:text-white">{tool.name}</span>
                    </div>
                    <ClayToggle
                      checked={tool.enabled}
                      color="purple"
                      label={`Toggle ${tool.name}`}
                      onChange={(next) =>
                        onUpdateAgent({
                          ...agent,
                          tools: agent.tools.map((t) => (t.id === tool.id ? { ...t, enabled: next } : t)),
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {tab === 'knowledge' ? (
              <div className="space-y-3">
                {knowledgeDocuments.filter((doc) => agent.knowledgeSources.some((source) => source.id === doc.id)).map((doc) => (
                  <div key={doc.id} className="clay-inset p-3.5 rounded-2xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="clay-icon-tile w-10 h-10 bg-[#F0E9FF] dark:bg-[#2A2147] text-[#8950F5] flex items-center justify-center"><FileText size={18} /></div>
                      <div><p className="text-sm font-bold text-[#24232B] dark:text-white">{doc.name}</p><p className="text-[11px] text-[#92909D]">{doc.chunkCount ?? 0} chunks · {doc.storageMode ?? 'storage pending'}</p></div>
                    </div>
                    <span className={`text-xs font-semibold ${doc.status === 'ready' ? 'text-[#39B980]' : 'text-[#D48A18]'}`}>{doc.status === 'ready' ? 'Indexed' : doc.status ?? 'Processing'}</span>
                  </div>
                ))}
                {knowledgeError ? <p className="text-xs text-[#C93B47]">{knowledgeError}</p> : null}
                <label className={`clay-btn-secondary w-full py-3 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer ${knowledgeBusy ? 'opacity-60 pointer-events-none' : ''}`}>
                  <Upload size={15} /> {knowledgeBusy ? 'Indexing document…' : 'Attach & Index Knowledge File'}
                  <input type="file" accept=".pdf,.txt,.md,.markdown,.csv,.json" className="hidden" disabled={knowledgeBusy} onChange={handleKnowledgeFile} />
                </label>
                <p className="text-[11px] text-[#92909D]">PDF, text, Markdown, CSV, and JSON are extracted on the server. A real embedding provider is required; no demo vectors are created.</p>
              </div>
            ) : null}

            {tab === 'testing' ? (
              <div className="space-y-3">
                <div className="clay-inset p-4 rounded-2xl h-64 overflow-y-auto space-y-3">
                  {chatMessages.map((msg, i) => (
                    <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[85%] px-4 py-2.5 rounded-2xl text-xs sm:text-sm whitespace-pre-wrap leading-relaxed ${
                          msg.role === 'user'
                            ? 'clay-nav-active text-white'
                            : 'bg-white dark:bg-[#1C1A29] border border-[#ECEAF1] dark:border-[#2C283E] text-[#24232B] dark:text-white shadow-sm'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleSendChat} className="flex items-center gap-2.5">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Ask your agent anything..."
                    aria-label="Test prompt"
                    className="clay-input flex-1 h-11 px-4 text-sm"
                  />
                  <button
                    type="submit"
                    className="clay-btn-primary h-11 px-5 text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send size={15} /> Send
                  </button>
                </form>
              </div>
            ) : null}

            <button
              type="button"
              onClick={saveAgent}
              className="clay-btn-primary w-full py-3.5 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles size={17} /> Save Agent
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
