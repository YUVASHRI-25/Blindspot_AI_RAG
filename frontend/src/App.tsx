import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileText,
  FolderPlus,
  Layers,
  MessageSquare,
  Network,
  Play,
  Radar,
  Settings,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { api } from "./api/client";
import { BlindSpotExplorer } from "./components/BlindSpotExplorer";
import { GapAwareQA } from "./components/GapAwareQA";
import { SystemMapView } from "./components/SystemMapView";
import type {
  BlindSpotItem,
  DocumentItem,
  GraphEdgeItem,
  GraphNodeItem,
  HealthResponse,
  UploadResultItem,
  Workspace,
} from "./types/api";

type TabId = "documents" | "graph" | "blindspots" | "qa";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWsId, setActiveWsId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [nodes, setNodes] = useState<GraphNodeItem[]>([]);
  const [edges, setEdges] = useState<GraphEdgeItem[]>([]);
  const [blindspots, setBlindspots] = useState<BlindSpotItem[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("documents");

  const [newWsName, setNewWsName] = useState("");
  const [newWsDesc, setNewWsDesc] = useState("");
  const [showNewWs, setShowNewWs] = useState(false);

  const [showSettings, setShowSettings] = useState(false);
  const [geminiKey, setGeminiKey] = useState(
    () => localStorage.getItem("blindspot_gemini_key") || ""
  );
  const [geminiModel, setGeminiModel] = useState(
    () => localStorage.getItem("blindspot_gemini_model") || "gemini-4-hydrogen"
  );

  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadResults, setUploadResults] = useState<UploadResultItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadHealthAndWorkspaces = useCallback(async () => {
    try {
      const [h, ws] = await Promise.all([api.health(), api.listWorkspaces()]);
      setHealth(h);
      setWorkspaces(ws);
      setActiveWsId((prev) =>
        prev && ws.some((w) => w.id === prev) ? prev : ws[0]?.id ?? null
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to connect to API");
    }
  }, []);

  const loadWorkspaceData = useCallback(async (wsId: string) => {
    try {
      const docs = await api.listDocuments(wsId);
      const ids = docs.map((d) => d.id);
      setDocuments(docs);
      setSelectedDocIds(ids);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load workspace data");
    }
  }, []);

  useEffect(() => {
    loadHealthAndWorkspaces();
  }, [loadHealthAndWorkspaces]);

  useEffect(() => {
    if (activeWsId) {
      loadWorkspaceData(activeWsId);
    } else {
      setDocuments([]);
      setSelectedDocIds([]);
      setNodes([]);
      setEdges([]);
      setBlindspots([]);
    }
  }, [activeWsId, loadWorkspaceData]);

  useEffect(() => {
    if (!activeWsId || selectedDocIds.length === 0) {
      setNodes([]);
      setEdges([]);
      setBlindspots([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      api.getGraph(activeWsId, selectedDocIds),
      api.listBlindSpots(activeWsId, selectedDocIds),
    ])
      .then(([graph, gaps]) => {
        if (cancelled) return;
        setNodes(graph.nodes);
        setEdges(graph.edges);
        setBlindspots(gaps);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to load analysis");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeWsId, selectedDocIds]);

  const activeWorkspace = workspaces.find((w) => w.id === activeWsId) ?? null;

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setErrorMsg(null);
    try {
      const created = await api.createWorkspace(newWsName.trim(), newWsDesc.trim());
      setWorkspaces((prev) => [created, ...prev]);
      setActiveWsId(created.id);
      setNewWsName("");
      setNewWsDesc("");
      setShowNewWs(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to create workspace");
    }
  };

  const handleDeleteWorkspace = async (id: string) => {
    setErrorMsg(null);
    try {
      await api.deleteWorkspace(id);
      await loadHealthAndWorkspaces();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete workspace");
    }
  };

  const handleFilesSelected = async (files: FileList | File[]) => {
    if (!activeWsId || files.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    setUploadResults([]);
    try {
      const res = await api.uploadDocuments(activeWsId, Array.from(files));
      setUploadResults(res.results);
      await Promise.all([loadWorkspaceData(activeWsId), loadHealthAndWorkspaces()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!activeWsId) return;
    setErrorMsg(null);
    try {
      await api.deleteDocument(activeWsId, docId);
      await Promise.all([loadWorkspaceData(activeWsId), loadHealthAndWorkspaces()]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to delete document");
    }
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  const toggleAllDocs = () => {
    setSelectedDocIds((prev) =>
      prev.length === documents.length ? [] : documents.map((d) => d.id)
    );
  };

  const handleRunAnalysis = async () => {
    if (!activeWsId || analyzing || selectedDocIds.length === 0) return;
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await api.analyzeWorkspace(activeWsId, selectedDocIds);
      setNodes(res.nodes);
      setEdges(res.edges);
      setBlindspots(res.blindspots);
      await loadHealthAndWorkspaces();
      if (activeTab === "documents") {
        setActiveTab("blindspots");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "BlindSpot analysis failed");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleUpdateBlindSpotStatus = async (
    id: string,
    status: "open" | "resolved" | "dismissed"
  ) => {
    if (!activeWsId) return;
    setErrorMsg(null);
    try {
      const updated = await api.updateBlindSpotStatus(activeWsId, id, status);
      setBlindspots((prev) => prev.map((b) => (b.id === id ? updated : b)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update status");
    }
  };

  const saveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("blindspot_gemini_key", geminiKey.trim());
    localStorage.setItem("blindspot_gemini_model", geminiModel.trim() || "gemini-2.5-flash");
    setShowSettings(false);
  };

  const navItems: { id: TabId; label: string; icon: typeof FileText; count?: number }[] = [
    { id: "documents", label: "Documents & Ingestion", icon: FileText, count: documents.length },
    { id: "graph", label: "System Dependency Map", icon: Network, count: nodes.length },
    { id: "blindspots", label: "BlindSpot Explorer", icon: Radar, count: blindspots.length },
    { id: "qa", label: "Gap-Aware Q&A", icon: MessageSquare },
  ];

  return (
    <div className="flex h-screen bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside className="flex w-72 flex-col border-r border-slate-800 bg-slate-900/70">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/40">
              <Radar className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-white">
                BlindSpotRAG
              </h1>
              <p className="text-xs text-slate-400">Missing Knowledge Engine</p>
            </div>
          </div>
          <button
            onClick={() => setShowSettings(true)}
            title="Gemini API Settings"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>

        {/* Workspaces */}
        <div className="border-b border-slate-800 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Workspaces
            </span>
            <button
              onClick={() => setShowNewWs((v) => !v)}
              className="flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-indigo-400 hover:bg-indigo-500/10"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New
            </button>
          </div>

          {showNewWs && (
            <form onSubmit={handleCreateWorkspace} className="mb-3 space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-2.5">
              <input
                type="text"
                placeholder="Workspace name..."
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                autoFocus
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={newWsDesc}
                onChange={(e) => setNewWsDesc(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowNewWs(false)}
                  className="rounded px-2 py-1 text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Create
                </button>
              </div>
            </form>
          )}

          <div className="max-h-48 space-y-1 overflow-y-auto">
            {workspaces.length === 0 ? (
              <p className="px-2 py-2 text-xs text-slate-500">
                No workspaces yet. Create one to upload documents.
              </p>
            ) : (
              workspaces.map((ws) => (
                <div
                  key={ws.id}
                  onClick={() => setActiveWsId(ws.id)}
                  className={`group flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-xs transition ${
                    ws.id === activeWsId
                      ? "bg-indigo-600/20 text-indigo-200 ring-1 ring-indigo-500/40"
                      : "text-slate-300 hover:bg-slate-800/70"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{ws.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {ws.document_count} docs · {ws.blindspot_count} gaps
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteWorkspace(ws.id);
                    }}
                    title="Delete workspace"
                    className="hidden rounded p-1 text-slate-500 hover:bg-red-500/20 hover:text-red-400 group-hover:block"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition ${
                  activeTab === item.id
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {typeof item.count === "number" && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* System Status Footer */}
        <div className="border-t border-slate-800 p-3 text-xs text-slate-400">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-emerald-400" />
              ChromaDB + SQLite
            </span>
            <span className="font-mono text-[11px] text-slate-300">
              {health ? `${health.chroma_chunks} chunks` : "offline"}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px]">
            <span>Gemini API</span>
            <span
              className={
                health?.gemini_configured || geminiKey
                  ? "text-emerald-400"
                  : "text-amber-400"
              }
            >
              {health?.gemini_configured || geminiKey ? "Configured" : "Key needed"}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/40 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              {activeWorkspace ? activeWorkspace.name : "Select or Create a Workspace"}
            </h2>
            <p className="text-xs text-slate-400">
              {activeWorkspace?.description ||
                "Upload any domain documents (PDF, DOCX, Markdown, TXT, JSON, YAML, Code) to index into ChromaDB & SQLite."}
            </p>
          </div>
          {activeWorkspace && (
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1">
                <Layers className="h-3.5 w-3.5 text-indigo-400" />
                {documents.length} Documents
              </span>
              <button
                onClick={handleRunAnalysis}
                disabled={analyzing || documents.length === 0 || selectedDocIds.length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {analyzing ? (
                  <>
                    <Sparkles className="h-3.5 w-3.5 animate-spin" />
                    Analyzing...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    {documents.length > 1
                      ? `Discover BlindSpots (${selectedDocIds.length}/${documents.length})`
                      : "Discover BlindSpots"}
                  </>
                )}
              </button>
            </div>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-6">
          {errorMsg && (
            <div className="mb-4 flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
                <span>{errorMsg}</span>
              </div>
              <button onClick={() => setErrorMsg(null)}>
                <X className="h-4 w-4 text-red-400" />
              </button>
            </div>
          )}

          {!activeWorkspace ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Radar className="mb-3 h-12 w-12 text-indigo-400/70" />
              <h3 className="text-sm font-semibold text-white">
                Create your first workspace
              </h3>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Use the <strong>New</strong> button in the sidebar to create a workspace for any system, architecture, SOP, or knowledge base.
              </p>
            </div>
          ) : activeTab === "documents" ? (
            <div className="space-y-6">
              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
                  dragActive
                    ? "border-indigo-400 bg-indigo-500/10"
                    : "border-slate-800 bg-slate-900/40 hover:border-slate-700 hover:bg-slate-900/70"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      handleFilesSelected(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <UploadCloud className="mb-3 h-9 w-9 text-indigo-400" />
                <p className="text-sm font-medium text-white">
                  {uploading
                    ? "Parsing, chunking, and embedding into ChromaDB..."
                    : "Drop any documents here or click to browse"}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Supports PDF, DOCX, Markdown, TXT, CSV, JSON, YAML, and source/config files
                </p>
              </div>

              {/* Upload Batch Results */}
              {uploadResults.length > 0 && (
                <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Upload Results
                  </h3>
                  <div className="space-y-1.5">
                    {uploadResults.map((res, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between rounded bg-slate-950/70 px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2 font-medium text-slate-200">
                          {res.status === "indexed" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-red-400" />
                          )}
                          {res.filename}
                        </span>
                        <span
                          className={
                            res.status === "indexed"
                              ? "text-emerald-400"
                              : "text-red-400"
                          }
                        >
                          {res.status === "indexed"
                            ? `${res.document?.chunk_count ?? 0} chunks indexed`
                            : res.error}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Indexed Documents Table */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40">
                <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Indexed Documents (Metadata in SQLite · Vectors in ChromaDB)
                  </h3>
                  {documents.length > 0 && (
                    <span className="text-[11px] text-slate-400">
                      {selectedDocIds.length} of {documents.length} selected for analysis & Q&A
                    </span>
                  )}
                </div>
                {documents.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    No documents indexed in this workspace yet.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                      <tr>
                        <th className="w-10 px-4 py-2.5">
                          <input
                            type="checkbox"
                            checked={
                              documents.length > 0 &&
                              selectedDocIds.length === documents.length
                            }
                            onChange={toggleAllDocs}
                            title="Select / deselect all documents"
                            className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500"
                          />
                        </th>
                        <th className="px-4 py-2.5 font-medium">File</th>
                        <th className="px-4 py-2.5 font-medium">Type</th>
                        <th className="px-4 py-2.5 font-medium">Size</th>
                        <th className="px-4 py-2.5 font-medium">Chunks</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {documents.map((doc) => {
                        const isSelected = selectedDocIds.includes(doc.id);
                        return (
                          <tr
                            key={doc.id}
                            className={`hover:bg-slate-800/30 ${
                              isSelected ? "bg-indigo-500/5" : ""
                            }`}
                          >
                            <td className="px-4 py-3">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleDocSelection(doc.id)}
                                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500"
                              />
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-200">
                              {doc.filename}
                            </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                            {doc.file_ext}
                          </td>
                          <td className="px-4 py-3 text-slate-400">
                            {formatBytes(doc.file_size)}
                          </td>
                          <td className="px-4 py-3 text-slate-300">
                            {doc.chunk_count}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-400">
                              <CheckCircle2 className="h-3 w-3" />
                              {doc.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => handleDeleteDoc(doc.id)}
                              className="rounded p-1 text-slate-500 hover:bg-red-500/15 hover:text-red-400"
                              title="Delete document"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : activeTab === "graph" ? (
            <SystemMapView
              nodes={nodes}
              edges={edges}
              analyzing={analyzing}
              hasDocuments={documents.length > 0}
              onRunAnalysis={handleRunAnalysis}
            />
          ) : activeTab === "blindspots" ? (
            <BlindSpotExplorer
              blindspots={blindspots}
              analyzing={analyzing}
              hasDocuments={documents.length > 0}
              exportUrl={api.exportAuditUrl(activeWorkspace.id, selectedDocIds)}
              onRunAnalysis={handleRunAnalysis}
              onUpdateStatus={handleUpdateBlindSpotStatus}
            />
          ) : (
            <GapAwareQA
              hasDocuments={documents.length > 0 && selectedDocIds.length > 0}
              onAsk={(q) => api.askQuestion(activeWorkspace.id, q, selectedDocIds)}
            />
          )}
        </div>
      </main>

      {/* Gemini Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={saveSettings}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Gemini Configuration
              </h3>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-300">
                  Gemini API Key (optional if set in backend/.env)
                </label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="AIza..."
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-300">
                  Gemini Model ID
                </label>
                <input
                  type="text"
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  placeholder="gemini-2.5-flash"
                  className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                className="rounded-md px-3 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Save Settings
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
