export interface Workspace {
  id: string;
  name: string;
  description: string;
  document_count: number;
  blindspot_count: number;
  created_at: string;
  updated_at: string;
}

export interface DocumentItem {
  id: string;
  workspace_id: string;
  filename: string;
  file_ext: string;
  file_size: number;
  content_hash: string;
  status: string;
  chunk_count: number;
  char_count: number;
  error_message: string | null;
  created_at: string;
}

export interface UploadResultItem {
  filename: string;
  status: "indexed" | "failed";
  document: DocumentItem | null;
  error: string | null;
}

export interface UploadResponse {
  workspace_id: string;
  results: UploadResultItem[];
}

export interface HealthResponse {
  status: string;
  gemini_configured: boolean;
  gemini_model: string;
  embedding_model: string;
  chroma_chunks: number;
}

export interface GraphNodeItem {
  id: string;
  workspace_id: string;
  name: string;
  node_type: string;
  description: string;
  source_doc_ids: string;
}

export interface GraphEdgeItem {
  id: string;
  workspace_id: string;
  source_node: string;
  target_node: string;
  relation: string;
  evidence: string;
  strength: number;
}

export interface GraphResponse {
  workspace_id: string;
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
}

export interface BlindSpotItem {
  id: string;
  workspace_id: string;
  title: string;
  gap_type: string;
  description: string;
  question: string;
  confidence: number;
  severity: "critical" | "high" | "medium" | "low";
  evidence_found: string;
  missing_aspect: string;
  suggested_action: string;
  status: "open" | "resolved" | "dismissed";
  created_at: string;
}

export interface AnalyzeResponse {
  workspace_id: string;
  node_count: number;
  edge_count: number;
  blindspot_count: number;
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  blindspots: BlindSpotItem[];
}

export interface CitationItem {
  filename: string;
  section: string;
  similarity: number;
  excerpt: string;
}

export interface QAResponse {
  answer: string;
  coverage_status: "covered" | "partial" | "blindspot";
  missing_details: string[];
  citations: CitationItem[];
  related_blindspots: BlindSpotItem[];
}
