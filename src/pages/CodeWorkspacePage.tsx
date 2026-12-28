import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  FileCode2,
  Play,
  Plus,
  Save,
  Search,
  Terminal,
  Upload,
} from 'lucide-react';
import { CODE_FILES, CODE_LANGUAGES, LANGUAGE_SNIPPETS } from '../data/mockData';

const WORKSPACE_STORAGE_KEY = 'flowpro.code-workspace.v1';

export function CodeWorkspacePage({
  onToast,
}: {
  onToast: (message: string, type?: 'success' | 'info' | 'error') => void;
}) {
  const [files, setFiles] = useState(CODE_FILES);
  const [activeId, setActiveId] = useState(CODE_FILES[0].id);
  const [openTabs, setOpenTabs] = useState([CODE_FILES[0].id, CODE_FILES[1].id, CODE_FILES[2].id]);
  const [bottomTab, setBottomTab] = useState<'console' | 'output' | 'errors'>('console');
  const [search, setSearch] = useState('');
  const [consoleLines] = useState<string[]>([
    'Local snippet editor. Code execution is disabled.',
    'Select a language from the Snippet Library or edit code directly.',
  ]);
  const [lastOutput] = useState('No execution output — code execution is disabled.');

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.every((file) => file && typeof file.id === 'string' && typeof file.content === 'string')) {
        setFiles(parsed); setActiveId(parsed[0]?.id ?? ''); setOpenTabs(parsed.slice(0, 3).map((file) => file.id));
      }
    } catch { /* Ignore malformed browser-local data and keep the bundled snippets. */ }
  }, []);

  const activeFile = files.find((f) => f.id === activeId) ?? files[0];

  const openFile = (id: string) => {
    setActiveId(id);
    setOpenTabs((tabs) => (tabs.includes(id) ? tabs : [...tabs, id]));
  };

  const updateContent = (content: string) => {
    setFiles((prev) => prev.map((f) => (f.id === activeFile.id ? { ...f, content } : f)));
  };

  const handleRun = () => {
    onToast('Code execution is disabled in this workspace; no code was run.', 'info');
  };

  const handleExport = () => {
    const url = URL.createObjectURL(new Blob([activeFile.content], { type: 'text/plain' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = activeFile.name; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    onToast(`Exported ${activeFile.name}`, 'success');
  };

  const handleSave = () => {
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(files));
      onToast('Snippet files saved in this browser.', 'success');
    } catch { onToast('Browser storage is unavailable; files were not saved.', 'error'); }
  };

  const loadSnippet = (lang: string) => {
    const extMap: Record<string, string> = {
      HTML: 'html', CSS: 'css', JavaScript: 'js', TypeScript: 'ts', Python: 'py',
      Java: 'java', Kotlin: 'kt', C: 'c', 'C++': 'cpp', 'C#': 'cs',
      PHP: 'php', Dart: 'dart', SQL: 'sql', JSON: 'json', XML: 'xml',
      YAML: 'yaml', Markdown: 'md', Bash: 'sh',
    };
    const existing = files.find((f) => f.language === lang);
    if (existing) {
      openFile(existing.id);
      return;
    }
    const newId = `snip-${lang.toLowerCase().replace(/[^a-z]/g, '')}`;
    const newFile = {
      id: newId,
      name: `snippet.${extMap[lang] ?? 'txt'}`,
      language: lang,
      content: LANGUAGE_SNIPPETS[lang] ?? `// ${lang} snippet`,
    };
    setFiles((prev) => [...prev, newFile]);
    openFile(newId);
    onToast(`Loaded ${lang} snippet`, 'info');
  };

  const linesCount = activeFile.content.split('\n').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#24232B] dark:text-white tracking-tight">
            Code Workspace
          </h1>
          <p className="text-sm text-[#757282] dark:text-[#B7B3C7] mt-0.5">
            Bundled sample snippets and browser-local editing · code execution disabled
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled
            title="Code bundle import is not configured"
            className="clay-btn-secondary px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-not-allowed opacity-60"
          >
            <Upload size={14} /> Import unavailable
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="clay-btn-secondary px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={14} /> Export
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="clay-btn-secondary px-3.5 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save size={14} /> Save
          </button>
          <button
            type="button"
            onClick={handleRun}
            className="clay-btn-primary px-4 py-2 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Play size={14} fill="currentColor" /> Run unavailable
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-4 items-stretch">
        {/* Explorer & Snippet Languages */}
        <aside className="lg:col-span-3 clay-card-sm p-4 flex flex-col gap-4 max-h-[620px] overflow-y-auto">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#92909D]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search files..."
              className="clay-input w-full h-9 pl-9 pr-3 text-xs"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-bold text-[#92909D]">Explorer</p>
              <button
                type="button"
                onClick={() => loadSnippet('JavaScript')}
                aria-label="New file"
                className="text-[#8950F5] cursor-pointer"
              >
                <Plus size={14} />
              </button>
            </div>
            <div className="space-y-1">
              {files
                .filter((f) => f.name.toLowerCase().includes(search.toLowerCase()))
                .map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => openFile(file.id)}
                    className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                      file.id === activeFile.id
                        ? 'bg-[#F0E9FF] dark:bg-[#2A2147] text-[#7040E8] dark:text-[#C5AEFF]'
                        : 'text-[#5F5C6E] dark:text-[#B7B3C7] hover:bg-[#F8F7FB] dark:hover:bg-[#231F36]'
                    }`}
                  >
                    <FileCode2 size={14} className="shrink-0" />
                    <span className="truncate">{file.name}</span>
                  </button>
                ))}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-1.5 mb-2">
              <BookOpen size={13} className="text-[#8950F5]" />
              <p className="text-[11px] font-bold text-[#92909D]">18 Language Snippets</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CODE_LANGUAGES.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => loadSnippet(lang)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                    activeFile.language === lang
                      ? 'bg-[#8950F5] text-white'
                      : 'clay-inset text-[#5F5C6E] dark:text-[#C5C0D8] hover:text-[#8950F5]'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Editor & Bottom Console */}
        <section className="lg:col-span-9 flex flex-col gap-4">
          <div className="clay-card overflow-hidden flex flex-col flex-1">
            {/* Tabs */}
            <div className="flex items-center gap-1 px-3 pt-2.5 pb-1 bg-[#F8F7FB] dark:bg-[#171522] border-b border-[#ECEAF1] dark:border-[#2C283E] overflow-x-auto">
              {openTabs.map((id) => {
                const f = files.find((x) => x.id === id);
                if (!f) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveId(id)}
                    className={`px-3.5 py-1.5 rounded-t-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                      id === activeFile.id
                        ? 'bg-white dark:bg-[#1C1A29] text-[#7040E8] dark:text-[#C5AEFF] shadow-sm'
                        : 'text-[#757282] dark:text-[#92909D] hover:text-[#24232B]'
                    }`}
                  >
                    {f.name}
                  </button>
                );
              })}
              <span className="ml-auto text-[11px] font-mono text-[#92909D] px-2">{activeFile.language}</span>
            </div>

            {/* Code Editing Surface */}
            <div className="flex bg-[#FAF9FD] dark:bg-[#14121F] min-h-[290px]">
              <div
                aria-hidden="true"
                className="py-4 px-3 text-right font-mono text-xs leading-6 text-[#A3A0B0] select-none border-r border-[#ECEAF1] dark:border-[#2C283E] bg-[#F3F1F9] dark:bg-[#191626]"
              >
                {Array.from({ length: Math.max(10, linesCount) }).map((_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>
              <textarea
                value={activeFile.content}
                onChange={(e) => updateContent(e.target.value)}
                spellCheck={false}
                aria-label={`Code editor for ${activeFile.name}`}
                className="flex-1 p-4 font-mono text-xs sm:text-[13px] leading-6 bg-transparent text-[#24232B] dark:text-[#EDE8FA] focus:outline-none resize-none"
              />
            </div>
          </div>

          {/* Console / Output / Errors */}
          <div className="clay-card-sm p-4">
            <div className="flex items-center gap-2 mb-3">
              <Terminal size={15} className="text-[#8950F5]" />
              {(['console', 'output', 'errors'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setBottomTab(t)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                    bottomTab === t
                      ? 'bg-[#F0E9FF] dark:bg-[#2A2147] text-[#7040E8] dark:text-[#C5AEFF]'
                      : 'text-[#92909D]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="clay-inset p-3.5 rounded-xl font-mono text-xs min-h-[96px] max-h-[140px] overflow-y-auto">
              {bottomTab === 'console' ? (
                consoleLines.map((line, i) => (
                  <div key={i} className="text-[#24232B] dark:text-[#DCD6F0] leading-5">
                    {line}
                  </div>
                ))
              ) : bottomTab === 'output' ? (
                <pre className="text-[#269E6B] whitespace-pre-wrap">{lastOutput}</pre>
              ) : (
                <p className="text-[#92909D]">No syntax or runtime errors detected.</p>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
