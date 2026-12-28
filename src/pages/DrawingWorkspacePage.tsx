import React, { useEffect, useRef, useState } from 'react';
import {
  Circle,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  Minus,
  PenTool,
  Plus,
  Save,
  Square,
  Trash2,
  Type,
} from 'lucide-react';

type Tool = 'pen' | 'eraser' | 'rect' | 'circle' | 'line' | 'text';

const COLORS = ['#8950F5', '#7040E8', '#39B980', '#438CEB', '#F2C94C', '#EC5A65', '#24232B'];
const DRAWING_STORAGE_KEY = 'flowpro.drawing.v1';

export function DrawingWorkspacePage({
  onToast,
}: {
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#8950F5');
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [drawing, setDrawing] = useState(false);
  const [startPt, setStartPt] = useState<{ x: number; y: number } | null>(null);
  const [layers, setLayers] = useState([
    { id: 'l-1', name: 'Diagram Base', visible: true },
    { id: 'l-2', name: 'Annotations', visible: true },
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw subtle starter sketch diagram matching FlowPro theme
    ctx.strokeStyle = '#E5DFFE';
    ctx.lineWidth = 1.5;
    for (let x = 24; x < canvas.width; x += 32) {
      for (let y = 24; y < canvas.height; y += 32) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fillStyle = '#D5CCF0';
        ctx.fill();
      }
    }
    ctx.fillStyle = '#F0E9FF';
    ctx.strokeStyle = '#8950F5';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(120, 120, 170, 76, 18);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(380, 120, 170, 76, 18);
    ctx.fillStyle = '#E8F8F0';
    ctx.strokeStyle = '#39B980';
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(290, 158);
    ctx.lineTo(380, 158);
    ctx.strokeStyle = '#8950F5';
    ctx.stroke();

    ctx.fillStyle = '#24232B';
    ctx.font = 'bold 14px Plus Jakarta Sans, sans-serif';
    ctx.fillText('Trigger Concept', 150, 163);
    ctx.fillText('AI Output Node', 414, 163);
    try {
      const saved = window.localStorage.getItem(DRAWING_STORAGE_KEY);
      if (!saved) return;
      const image = new Image();
      image.onload = () => ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.src = saved;
    } catch { /* Keep the starter canvas when browser-local data is unavailable. */ }
  }, []);

  const getPos = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const scaleX = e.currentTarget.width / rect.width;
    const scaleY = e.currentTarget.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const onDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = getPos(e);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;

    if (tool === 'text') {
      ctx.fillStyle = color;
      ctx.font = 'bold 16px Plus Jakarta Sans, sans-serif';
      ctx.fillText('Flow Note', pos.x, pos.y);
      return;
    }

    setDrawing(true);
    setStartPt(pos);
    if (tool === 'pen' || tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
    }
  };

  const onMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing || (tool !== 'pen' && tool !== 'eraser')) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pos = getPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.strokeStyle = tool === 'eraser' ? '#FFFFFF' : color;
    ctx.lineWidth = tool === 'eraser' ? strokeWidth * 3 : strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  const onUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    setDrawing(false);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !startPt) return;
    const end = getPos(e);
    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;
    if (tool === 'rect') {
      ctx.beginPath();
      ctx.roundRect(startPt.x, startPt.y, end.x - startPt.x, end.y - startPt.y, 12);
      ctx.stroke();
    } else if (tool === 'circle') {
      const r = Math.hypot(end.x - startPt.x, end.y - startPt.y);
      ctx.beginPath();
      ctx.arc(startPt.x, startPt.y, r, 0, Math.PI * 2);
      ctx.stroke();
    } else if (tool === 'line') {
      ctx.beginPath();
      ctx.moveTo(startPt.x, startPt.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    setStartPt(null);
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    onToast('Canvas cleared', 'info');
  };

  const handleExport = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flowpro-sketch.png';
    a.click();
    onToast('Exported flowpro-sketch.png', 'success');
  };

  const handleSave = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      window.localStorage.setItem(DRAWING_STORAGE_KEY, canvas.toDataURL('image/png'));
      onToast('Sketch saved in this browser.', 'success');
    } catch { onToast('Browser storage is unavailable; sketch was not saved.', 'error'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            Drawing & Visual Workspace
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-0.5">
            Sketch automation blueprints, wireframes, and AI agent flows freely.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleClear} className="clay-btn-secondary px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
            <Trash2 size={14} /> Clear
          </button>
          <button type="button" onClick={handleSave} className="clay-btn-secondary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <Save size={14} /> Save
          </button>
          <button type="button" onClick={handleExport} className="clay-btn-primary px-4 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <Download size={14} /> Export PNG
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-4 items-start">
        {/* Toolbar + Color Picker */}
        <aside className="lg:col-span-2 clay-card-sm p-3.5 space-y-5">
          <div>
            <p className="text-[11px] font-bold text-[#92909D] mb-2">Tools</p>
            <div className="grid grid-cols-3 lg:grid-cols-2 gap-2">
              {(
                [
                  { id: 'pen', label: 'Pen', icon: <PenTool size={16} /> },
                  { id: 'eraser', label: 'Eraser', icon: <Eraser size={16} /> },
                  { id: 'rect', label: 'Rect', icon: <Square size={16} /> },
                  { id: 'circle', label: 'Circle', icon: <Circle size={16} /> },
                  { id: 'line', label: 'Line', icon: <Minus size={16} /> },
                  { id: 'text', label: 'Text', icon: <Type size={16} /> },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTool(t.id)}
                  aria-label={t.label}
                  className={`p-2.5 rounded-xl flex flex-col items-center gap-1 text-[10px] font-bold cursor-pointer ${
                    tool === t.id ? 'clay-nav-active text-white' : 'clay-inset text-[#5F5C6E] dark:text-[#C5C0D8]'
                  }`}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-bold text-[#92909D] mb-2">Color</p>
            <div className="flex flex-wrap gap-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  onClick={() => setColor(c)}
                  className={`w-7 h-7 rounded-full cursor-pointer border-2 transition-transform ${
                    color === c ? 'scale-110 border-[#24232B] dark:border-white' : 'border-white shadow-sm'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-bold text-[#92909D] mb-1.5">
              <span>Stroke</span>
              <span>{strokeWidth}px</span>
            </div>
            <input
              type="range"
              min="2"
              max="16"
              value={strokeWidth}
              onChange={(e) => setStrokeWidth(parseInt(e.target.value, 10))}
              className="clay-slider w-full"
            />
          </div>
        </aside>

        {/* Drawing Canvas */}
        <div className="lg:col-span-7 clay-card p-3 overflow-hidden">
          <canvas
            ref={canvasRef}
            width={780}
            height={440}
            onMouseDown={onDown}
            onMouseMove={onMove}
            onMouseUp={onUp}
            onMouseLeave={() => setDrawing(false)}
            data-testid="drawing-canvas"
            className="w-full h-auto rounded-2xl border border-[#ECEAF1] cursor-crosshair bg-white touch-none"
          />
        </div>

        {/* Layers Panel */}
        <aside className="lg:col-span-3 clay-card-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers size={15} className="text-[#8950F5]" />
              <h2 className="text-sm font-extrabold">Layers</h2>
            </div>
            <button
              type="button"
              onClick={() =>
                setLayers((prev) => [
                  ...prev,
                  { id: `l-${Date.now()}`, name: `Layer ${prev.length + 1}`, visible: true },
                ])
              }
              aria-label="Add layer"
              className="clay-btn-secondary w-7 h-7 flex items-center justify-center cursor-pointer"
            >
              <Plus size={14} />
            </button>
          </div>
          <div className="space-y-2">
            {layers.map((l) => (
              <div key={l.id} className="clay-inset px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold">
                <span className={l.visible ? '' : 'opacity-45 line-through'}>{l.name}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Toggle ${l.name} visibility`}
                    onClick={() =>
                      setLayers((prev) => prev.map((x) => (x.id === l.id ? { ...x, visible: !x.visible } : x)))
                    }
                    className="text-[#757282] cursor-pointer"
                  >
                    {l.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  {layers.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Delete ${l.name}`}
                      onClick={() => setLayers((prev) => prev.filter((x) => x.id !== l.id))}
                      className="text-[#C93B47] cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
