from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, Field


class WorkspaceCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: str = ""


class WorkspaceOut(BaseModel):
    id: str
    name: str
    description: str
    document_count: int = 0
    blindspot_count: int = 0
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class DocumentOut(BaseModel):
    id: str
    workspace_id: str
    filename: str
    file_ext: str
    file_size: int
    content_hash: str
    status: str
    chunk_count: int
    char_count: int
    error_message: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class UploadResultItem(BaseModel):
    filename: str
    status: str
    document: Optional[DocumentOut] = None
    error: Optional[str] = None


class UploadResponse(BaseModel):
    workspace_id: str
    results: List[UploadResultItem]


class HealthResponse(BaseModel):
    status: str
    gemini_configured: bool
    gemini_model: str
    embedding_model: str
    chroma_chunks: int


class GraphNodeOut(BaseModel):
    id: str
    workspace_id: str
    name: str
    node_type: str
    description: str
    source_doc_ids: str

    model_config = {"from_attributes": True}


class GraphEdgeOut(BaseModel):
    id: str
    workspace_id: str
    source_node: str
    target_node: str
    relation: str
    evidence: str
    strength: float

    model_config = {"from_attributes": True}


class GraphResponse(BaseModel):
    workspace_id: str
    nodes: List[GraphNodeOut]
    edges: List[GraphEdgeOut]


class BlindSpotOut(BaseModel):
    id: str
    workspace_id: str
    title: str
    gap_type: str
    description: str
    question: str
    confidence: float
    severity: str
    evidence_found: str
    missing_aspect: str
    suggested_action: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class BlindSpotStatusUpdate(BaseModel):
    status: str = Field(..., pattern="^(open|resolved|dismissed)$")


class AnalyzeRequest(BaseModel):
    document_ids: Optional[List[str]] = None


class AnalyzeResponse(BaseModel):
    workspace_id: str
    node_count: int
    edge_count: int
    blindspot_count: int
    nodes: List[GraphNodeOut]
    edges: List[GraphEdgeOut]
    blindspots: List[BlindSpotOut]


class QARequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=2000)
    document_ids: Optional[List[str]] = None


class CitationOut(BaseModel):
    filename: str
    section: str
    similarity: float
    excerpt: str


class QAResponse(BaseModel):
    answer: str
    coverage_status: str
    missing_details: List[str]
    citations: List[CitationOut]
    related_blindspots: List[BlindSpotOut]

