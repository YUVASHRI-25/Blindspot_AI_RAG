import type {
  AnalyzeResponse,
  BlindSpotItem,
  DocumentItem,
  GraphResponse,
  HealthResponse,
  QAResponse,
  UploadResponse,
  Workspace,
} from "../types/api";

const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env
    ?.VITE_API_BASE_URL || "http://localhost:8000";

function getLlmHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const key = localStorage.getItem("blindspot_gemini_key")?.trim();
  const model = localStorage.getItem("blindspot_gemini_model")?.trim();
  if (key) headers["X-Gemini-Api-Key"] = key;
  if (model) headers["X-Gemini-Model"] = model;
  return headers;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...getLlmHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = body.detail;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthResponse>("/api/health"),

  listWorkspaces: () => request<Workspace[]>("/api/workspaces"),

  createWorkspace: (name: string, description = "") =>
    request<Workspace>("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description }),
    }),

  deleteWorkspace: (workspaceId: string) =>
    request<{ deleted: boolean }>(`/api/workspaces/${workspaceId}`, {
      method: "DELETE",
    }),

  listDocuments: (workspaceId: string) =>
    request<DocumentItem[]>(`/api/workspaces/${workspaceId}/documents`),

  uploadDocuments: (workspaceId: string, files: File[]) => {
    const formData = new FormData();
    files.forEach((f) => formData.append("files", f));
    return request<UploadResponse>(
      `/api/workspaces/${workspaceId}/documents/upload`,
      {
        method: "POST",
        body: formData,
      }
    );
  },

  deleteDocument: (workspaceId: string, documentId: string) =>
    request<{ deleted: boolean }>(
      `/api/workspaces/${workspaceId}/documents/${documentId}`,
      { method: "DELETE" }
    ),

  analyzeWorkspace: (workspaceId: string, documentIds?: string[]) =>
    request<AnalyzeResponse>(`/api/workspaces/${workspaceId}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        documentIds && documentIds.length > 0
          ? { document_ids: documentIds }
          : {}
      ),
    }),

  getGraph: (workspaceId: string, documentIds?: string[]) => {
    const qs =
      documentIds && documentIds.length > 0
        ? `?document_ids=${encodeURIComponent(documentIds.join(","))}`
        : "";
    return request<GraphResponse>(`/api/workspaces/${workspaceId}/graph${qs}`);
  },

  listBlindSpots: (workspaceId: string, documentIds?: string[]) => {
    const qs =
      documentIds && documentIds.length > 0
        ? `?document_ids=${encodeURIComponent(documentIds.join(","))}`
        : "";
    return request<BlindSpotItem[]>(
      `/api/workspaces/${workspaceId}/blindspots${qs}`
    );
  },

  updateBlindSpotStatus: (
    workspaceId: string,
    blindspotId: string,
    status: "open" | "resolved" | "dismissed"
  ) =>
    request<BlindSpotItem>(
      `/api/workspaces/${workspaceId}/blindspots/${blindspotId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      }
    ),

  askQuestion: (workspaceId: string, question: string, documentIds?: string[]) =>
    request<QAResponse>(`/api/workspaces/${workspaceId}/qa`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        documentIds && documentIds.length > 0
          ? { question, document_ids: documentIds }
          : { question }
      ),
    }),

  exportAuditUrl: (workspaceId: string, documentIds?: string[]) => {
    const qs =
      documentIds && documentIds.length > 0
        ? `?document_ids=${encodeURIComponent(documentIds.join(","))}`
        : "";
    return `${API_BASE}/api/workspaces/${workspaceId}/export${qs}`;
  },
};
