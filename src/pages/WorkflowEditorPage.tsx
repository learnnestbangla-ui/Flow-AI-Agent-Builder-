import React, { useCallback, useEffect, useState } from 'react';
import {
  addEdge,
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  type Edge,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import {
  ArrowLeft,
  Download,
  History,
  PanelLeft,
  Play,
  Plus,
  Redo2,
  Save,
  Share2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import * as api from '../services/api';
import type { ModalType, NodeLibraryItem, WorkflowItem } from '../types/flowpro';
import { ServiceIcon } from '../components/ui/ServiceIcon';

interface FlowNodeData extends Record<string, unknown> {
  nodeType?: string;
  config?: Record<string, unknown>;
  label: string;
  subtitle: string;
  iconKey: string;
  bg: string;
  accent: string;
  category: string;
}

function ClayFlowNode({ data, selected }: NodeProps<Node<FlowNodeData>>) {
  return (
    <div
      className={`clay-card-sm px-5 py-4 min-w-[168px] flex flex-col items-center text-center transition-all ${
        selected ? 'ring-2 ring-[#8950F5] ring-offset-2 dark:ring-offset-[#111019]' : ''
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ background: data.accent || '#8950F5' }}
      />
      <Handle
        type="target"
        position={Position.Top}
        id="top-target"
        style={{ background: data.accent || '#8950F5' }}
      />
      <div
        className="clay-icon-tile w-12 h-12 flex items-center justify-center mb-2.5"
        style={{ backgroundColor: data.bg || '#F0E9FF' }}
      >
        <ServiceIcon iconKey={data.iconKey} size={26} />
      </div>
      <p className="text-sm font-extrabold text-[#24232B] dark:text-white leading-tight">{data.label}</p>
      <p className="text-[11px] font-medium text-[#757282] dark:text-[#B7B3C7] mt-0.5">{data.subtitle}</p>
      <Handle
        type="source"
        position={Position.Right}
        style={{ background: data.accent || '#39B980' }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bottom-source"
        style={{ background: data.accent || '#8950F5' }}
      />
    </div>
  );
}

const nodeTypes = { clayNode: ClayFlowNode };

const DEFAULT_NODES: Node<FlowNodeData>[] = [
  {
    id: 'gmail-1',
    type: 'clayNode',
    position: { x: 40, y: 40 },
    data: { label: 'Gmail', subtitle: 'Trigger', iconKey: 'gmail', bg: '#FDECEB', accent: '#39B980', category: 'triggers', nodeType: 'n-gmail-trig' },
  },
  {
    id: 'agent-1',
    type: 'clayNode',
    position: { x: 310, y: 40 },
    data: { label: 'AI Agent', subtitle: '(Analyze)', iconKey: 'openai', bg: '#E8F7F2', accent: '#8950F5', category: 'ai', nodeType: 'n-ai-agent' },
  },
  {
    id: 'sheets-1',
    type: 'clayNode',
    position: { x: 40, y: 230 },
    data: { label: 'Google Sheets', subtitle: '(Add Row)', iconKey: 'sheets', bg: '#E8F8F0', accent: '#438CEB', category: 'actions', nodeType: 'n-sheets' },
  },
  {
    id: 'telegram-1',
    type: 'clayNode',
    position: { x: 310, y: 230 },
    data: { label: 'Telegram', subtitle: '(Send Message)', iconKey: 'telegram', bg: '#E6F5FD', accent: '#229ED9', category: 'actions', nodeType: 'n-telegram-msg' },
  },
];

const DEFAULT_EDGES: Edge[] = [
  {
    id: 'e-1',
    source: 'gmail-1',
    target: 'agent-1',
    animated: true,
    style: { stroke: '#39B980', strokeWidth: 2.8 },
  },
  {
    id: 'e-2',
    source: 'agent-1',
    sourceHandle: 'bottom-source',
    target: 'sheets-1',
    targetHandle: 'top-target',
    animated: true,
    style: { stroke: '#8950F5', strokeWidth: 2.8 },
  },
  {
    id: 'e-3',
    source: 'sheets-1',
    target: 'telegram-1',
    style: { stroke: '#F2A93B', strokeWidth: 2.8 },
  },
];

interface WorkflowEditorPageProps {
  workflow: WorkflowItem | null;
  onBack: () => void;
  onOpenModal: (m: ModalType) => void;
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}

export function WorkflowEditorPage({
  workflow,
  onBack,
  onOpenModal,
  onToast,
}: WorkflowEditorPageProps) {
  const [title, setTitle] = useState(workflow?.name ?? 'My Workflow');
  const [nodeLibrary, setNodeLibrary] = useState<NodeLibraryItem[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<FlowNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [configTab, setConfigTab] = useState<'config' | 'properties' | 'settings'>('config');
  const [historyStack, setHistoryStack] = useState<{ nodes: Node<FlowNodeData>[]; edges: Edge[] }[]>([]);
  const [redoStack, setRedoStack] = useState<{ nodes: Node<FlowNodeData>[]; edges: Edge[] }[]>([]);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  useEffect(() => { void api.listNodes().then(setNodeLibrary).catch((error: Error) => onToast(`Node registry unavailable: ${error.message}`, 'error')); }, []);

  const inferNodeType = (n: (typeof nodes)[number]): string => {
    if (n.data.nodeType && n.data.nodeType !== 'clayNode') return n.data.nodeType;
    if (n.type && n.type !== 'clayNode') return n.type;
    const byLabel = nodeLibrary.find((i) => i.name.toLowerCase() === n.data.label.toLowerCase());
    if (byLabel) return byLabel.id;
    const byIcon = nodeLibrary.find((i) => i.iconKey === n.data.iconKey);
    return byIcon?.id ?? 'n-custom';
  };

  const buildDefinition = () => ({
    nodes: nodes.map((n) => ({
      id: n.id,
      type: inferNodeType(n),
      position: n.position,
      data: { label: n.data.label, subtitle: n.data.subtitle, iconKey: n.data.iconKey, bg: n.data.bg, accent: n.data.accent, category: n.data.category },
      config: (n.data.config ?? {}) as Record<string, unknown>,
    })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? undefined, targetHandle: e.targetHandle ?? undefined, label: e.label })),
  });

  const handleSave = async (showModal = true): Promise<boolean> => {
    if (!workflow) return false;
    const definition = buildDefinition();
    try {
      await api.patchWorkflow(workflow.id, { name: title, definition });
    } catch (error) {
      onToast(`Workflow was not saved: ${error instanceof Error ? error.message : String(error)}`, 'error');
      return false;
    }
    if (showModal) onOpenModal({ type: 'success', title: 'Success!', message: 'Workflow saved to the FlowPro backend.' });
    else onToast('Workflow saved', 'success');
    return true;
  };

  useEffect(() => {
    setTitle(workflow?.name ?? 'My Workflow');
    setNodes([]); setEdges([]); setSelectedNodeId(null);
    if (!workflow) return;
    api.getWorkflow(workflow.id).then((w) => {
      const def = w?.definition;
      if (def?.nodes?.length) {
        setNodes(def.nodes.map((n: any) => ({ id: n.id, type: 'clayNode', position: n.position ?? { x: 40, y: 40 }, data: { ...(n.data ?? {}), nodeType: n.type, config: n.config ?? {} } })));
        setEdges((def.edges ?? []).map((e: any) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, label: e.label, animated: true, style: { stroke: '#8950F5', strokeWidth: 2.6 } })));
      }
    }).catch((error: Error) => {
      setNodes([]); setEdges([]);
      onToast(`Workflow definition could not be loaded: ${error.message}`, 'error');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflow?.id]);

  const pushSnapshot = useCallback(() => {
    setHistoryStack((h) => [...h.slice(-15), { nodes, edges }]);
    setRedoStack([]);
  }, [nodes, edges]);

  const onConnect = useCallback(
    (params: Connection) => {
      pushSnapshot();
      setEdges((eds) =>
        addEdge(
          {
            ...params,
            animated: true,
            style: { stroke: '#8950F5', strokeWidth: 2.6 },
          },
          eds
        )
      );
      onToast('Nodes connected', 'info');
    },
    [setEdges, pushSnapshot, onToast]
  );

  const addNodeFromLibrary = (item: NodeLibraryItem) => {
    pushSnapshot();
    const id = `${item.id}-${Date.now().toString().slice(-4)}`;
    const newNode: Node<FlowNodeData> = {
      id,
      type: 'clayNode',
      position: {
        x: 200 + ((nodes.length * 42) % 260),
        y: 160 + ((nodes.length * 36) % 220),
      },
      data: {
        nodeType: item.id,
        label: item.name,
        subtitle: item.subtitle,
        iconKey: item.iconKey,
        bg: item.bg,
        accent: item.color,
        category: item.category,
      },
    };
    setNodes((ns) => [...ns, newNode]);
    setSelectedNodeId(id);
    onToast(`Added ${item.name} node`, 'success');
  };

  const handleUndo = () => {
    if (historyStack.length === 0) return;
    const prev = historyStack[historyStack.length - 1];
    setRedoStack((r) => [...r, { nodes, edges }]);
    setHistoryStack((h) => h.slice(0, -1));
    setNodes(prev.nodes);
    setEdges(prev.edges);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setHistoryStack((h) => [...h, { nodes, edges }]);
    setRedoStack((r) => r.slice(0, -1));
    setNodes(next.nodes);
    setEdges(next.edges);
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId) return;
    pushSnapshot();
    setNodes((ns) => ns.filter((n) => n.id !== selectedNodeId));
    setEdges((es) => es.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
    onToast('Node removed', 'info');
  };

  const clearCanvas = () => {
    pushSnapshot();
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    onToast('Switched to Empty Workflow Canvas', 'info');
  };

  const loadSampleFlow = () => {
    pushSnapshot();
    setNodes(DEFAULT_NODES);
    setEdges(DEFAULT_EDGES);
    onToast('Loaded the sample Email → AI Agent flow locally; it is not saved until you save the workflow.', 'info');
  };

  const groupedPalette: { label: string; items: NodeLibraryItem[] }[] = [
    { label: 'Triggers', items: nodeLibrary.filter((n) => n.category === 'triggers').slice(0, 3) },
    { label: 'Actions', items: nodeLibrary.filter((n) => n.category === 'actions').slice(0, 3) },
    { label: 'AI & Tools', items: nodeLibrary.filter((n) => n.category === 'ai').slice(0, 3) },
    { label: 'Logic', items: nodeLibrary.filter((n) => n.category === 'logic').slice(0, 2) },
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-118px)] lg:h-[calc(100vh-96px)] min-h-[560px] gap-3">
      {/* Top Toolbar (matching reference #2 and #5) */}
      <div className="clay-card-sm px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to workflows"
            className="clay-btn-secondary w-9 h-9 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ArrowLeft size={16} />
          </button>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="Workflow title"
            className="bg-transparent font-extrabold text-sm sm:text-base text-[#24232B] dark:text-white focus:outline-none border-b border-transparent focus:border-[#8950F5] px-1 max-w-[200px] sm:max-w-[260px]"
          />
          <button
            type="button"
            onClick={() => setShowLeftPanel((v) => !v)}
            aria-label="Toggle node panel"
            className="clay-btn-secondary px-2.5 h-8 text-xs font-semibold hidden md:flex items-center gap-1.5 cursor-pointer"
          >
            <PanelLeft size={14} /> Nodes
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="clay-inset flex items-center gap-0.5 p-1 rounded-xl">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyStack.length === 0}
              aria-label="Undo"
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-[#231F36] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 size={14} />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo"
              className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white dark:hover:bg-[#231F36] disabled:opacity-35 cursor-pointer"
            >
              <Redo2 size={14} />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowHistory((h) => !h)}
            className="clay-btn-secondary px-3 h-9 text-xs font-semibold hidden sm:flex items-center gap-1.5 cursor-pointer"
          >
            <History size={14} /> History
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'share-workflow', workflowName: title })}
            aria-label="Share workflow"
            className="clay-btn-secondary w-9 h-9 flex items-center justify-center cursor-pointer"
          >
            <Share2 size={14} />
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: 'export-workflow', workflowName: title })}
            aria-label="Export workflow"
            className="clay-btn-secondary w-9 h-9 flex items-center justify-center cursor-pointer"
          >
            <Download size={14} />
          </button>
          <button
            type="button"
            onClick={async () => { await handleSave(false); onOpenModal({ type: 'run-workflow', workflowName: title }); }}
            className="clay-btn-secondary px-3.5 h-9 text-xs font-bold flex items-center gap-1.5 text-[#269E6B] cursor-pointer"
          >
            <Play size={14} fill="currentColor" /> Run
          </button>
          <button
            type="button"
onClick={() => void handleSave(true)}
            className="clay-btn-primary px-4 h-9 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save size={14} /> Save
          </button>
        </div>
      </div>

      {/* Main Editor Body */}
      <div className="flex-1 flex gap-3 min-h-0 relative">
        {/* Left Node Palette */}
        {showLeftPanel ? (
          <aside className="hidden md:flex flex-col w-60 shrink-0 clay-card-sm p-3.5 overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-extrabold text-[#24232B] dark:text-white">Nodes</h2>
              <button
                type="button"
                onClick={() => setShowLeftPanel(false)}
                aria-label="Close nodes panel"
                className="text-[#92909D] hover:text-[#24232B] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="space-y-4">
              {groupedPalette.map((grp) => (
                <div key={grp.label}>
                  <p className="text-[11px] font-bold text-[#92909D] mb-2">{grp.label}</p>
                  <div className="space-y-2">
                    {grp.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => addNodeFromLibrary(item)}
                        className="w-full clay-inset p-2.5 rounded-xl flex items-center gap-2.5 text-left hover:border-[#8950F5] transition-colors cursor-pointer"
                      >
                        <div
                          className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: item.bg }}
                        >
                          <ServiceIcon iconKey={item.iconKey} size={17} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[#24232B] dark:text-white truncate">{item.name}</p>
                        </div>
                        <Plus size={13} className="text-[#8950F5] shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={nodes.length === 0 ? loadSampleFlow : clearCanvas}
              className="clay-btn-secondary w-full py-2 text-[11.5px] font-semibold mt-4 cursor-pointer"
            >
              {nodes.length === 0 ? 'Load Sample Flow' : 'Clear to Empty Canvas'}
            </button>
          </aside>
        ) : null}

        {/* React Flow Infinite Canvas */}
        <div
          className="flex-1 clay-card overflow-hidden relative bg-[#FAF9FD] dark:bg-[#14121F]"
          data-testid="workflow-canvas"
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => setSelectedNodeId(n.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.36, maxZoom: 0.95 }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.6} color="#D8D2E8" />
            <Controls showInteractive={false} />
            <MiniMap
              nodeColor="#8950F5"
              maskColor="rgba(240,233,255,0.45)"
              style={{ width: 132, height: 88 }}
            />
          </ReactFlow>

          {nodes.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="clay-card p-6 text-center pointer-events-auto max-w-xs">
                <p className="text-base font-extrabold text-[#24232B] dark:text-white">Empty Canvas</p>
                <p className="text-xs text-[#757282] dark:text-[#B7B3C7] mt-1 mb-4">
                  Click any node from the palette or restore the sample automation flow.
                </p>
                <button
                  type="button"
                  onClick={loadSampleFlow}
                  className="clay-btn-primary px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  Load Sample Flow
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Right Node Configuration / Properties / Settings Panel */}
        {selectedNode ? (
          <aside className="hidden lg:flex flex-col w-72 shrink-0 clay-card-sm p-4 overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="clay-icon-tile w-9 h-9 flex items-center justify-center shrink-0"
                  style={{ backgroundColor: selectedNode.data.bg }}
                >
                  <ServiceIcon iconKey={selectedNode.data.iconKey} size={18} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-extrabold truncate">{selectedNode.data.label}</p>
                  <p className="text-[11px] text-[#92909D]">{selectedNode.data.category}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close node inspector"
                className="text-[#92909D] hover:text-[#24232B] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="clay-inset p-1 rounded-xl grid grid-cols-3 gap-1 mb-4">
              {(['config', 'properties', 'settings'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setConfigTab(t)}
                  className={`py-1.5 text-[11px] font-bold rounded-lg capitalize cursor-pointer ${
                    configTab === t ? 'clay-nav-active text-white' : 'text-[#757282]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="space-y-3.5 flex-1">
              <div>
                <label className="block text-[11.5px] font-bold mb-1">Display Label</label>
                <input
                  value={selectedNode.data.label}
                  onChange={(e) =>
                    setNodes((ns) =>
                      ns.map((n) =>
                        n.id === selectedNode.id
                          ? { ...n, data: { ...n.data, label: e.target.value } }
                          : n
                      )
                    )
                  }
                  className="clay-input w-full h-10 px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-bold mb-1">Action Subtitle</label>
                <input
                  value={selectedNode.data.subtitle}
                  onChange={(e) =>
                    setNodes((ns) =>
                      ns.map((n) =>
                        n.id === selectedNode.id
                          ? { ...n, data: { ...n.data, subtitle: e.target.value } }
                          : n
                      )
                    )
                  }
                  className="clay-input w-full h-10 px-3 text-xs"
                />
              </div>
              {configTab === 'config' ? (
                <div>
                  <label className="block text-[11.5px] font-bold mb-1">JSON Parameters</label>
                  <textarea
                    rows={5}
                    defaultValue={JSON.stringify(selectedNode.data.config ?? { retryOnFail: true, timeoutMs: 15000, output: 'json' }, null, 2)}
                    onBlur={(e) => {
                      try {
                        const parsed = JSON.parse(e.target.value || '{}');
                        setNodes((ns) => ns.map((n) => (n.id === selectedNode.id ? { ...n, data: { ...n.data, config: parsed } } : n)));
                      } catch { onToast('Invalid JSON parameters', 'error'); }
                    }}
                    className="clay-input w-full p-3 text-[11px] font-mono resize-none"
                  />
                </div>
              ) : null}
              {configTab === 'properties' ? (
                <div className="clay-inset p-3 rounded-xl text-xs space-y-1.5">
                  <p><span className="font-bold">Node ID:</span> <span className="font-mono">{selectedNode.id}</span></p>
                  <p><span className="font-bold">Position:</span> {Math.round(selectedNode.position.x)}, {Math.round(selectedNode.position.y)}</p>
                  <p><span className="font-bold">Category:</span> {selectedNode.data.category}</p>
                </div>
              ) : null}
              {configTab === 'settings' ? (
                <div className="space-y-2.5 text-xs">
                  <label className="flex items-center justify-between clay-inset p-2.5 rounded-xl">
                    <span>Retry on error</span>
                    <input type="checkbox" defaultChecked className="accent-[#8950F5]" />
                  </label>
                  <label className="flex items-center justify-between clay-inset p-2.5 rounded-xl">
                    <span>Always output data</span>
                    <input type="checkbox" className="accent-[#8950F5]" />
                  </label>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={deleteSelectedNode}
              className="clay-btn-danger w-full py-2.5 text-xs font-bold flex items-center justify-center gap-1.5 mt-4 cursor-pointer"
            >
              <Trash2 size={14} /> Remove Node
            </button>
          </aside>
        ) : showHistory ? (
          <aside className="hidden lg:flex flex-col w-72 shrink-0 clay-card-sm p-4 overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-extrabold">Version History</h3>
              <button type="button" onClick={() => setShowHistory(false)} aria-label="Close history" className="cursor-pointer">
                <X size={15} />
              </button>
            </div>
            <div className="space-y-2.5">
              {[
                { v: 'Current Draft', time: 'Just now', note: 'Active React Flow canvas' },
                { v: 'Version 1.4', time: '2h ago', note: 'Added Telegram notifier branch' },
                { v: 'Version 1.3', time: 'Yesterday', note: 'Tuned AI Agent system prompt' },
                { v: 'Version 1.0', time: 'Dec 21, 2026', note: 'Initial Gmail → Sheets flow' },
              ].map((ver) => (
                <div key={ver.v} className="clay-inset p-3 rounded-xl">
                  <p className="text-xs font-bold text-[#24232B] dark:text-white">{ver.v}</p>
                  <p className="text-[11px] text-[#757282] dark:text-[#B7B3C7]">{ver.note}</p>
                  <p className="text-[10.5px] text-[#92909D] mt-1">{ver.time}</p>
                </div>
              ))}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
