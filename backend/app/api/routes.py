import hashlib
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import PlainTextResponse
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.db import BlindSpotRecord, DocumentRecord, GraphEdge, GraphNode, Workspace, get_db
from app.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    BlindSpotOut,
    BlindSpotStatusUpdate,
    DocumentOut,
    GraphResponse,
    HealthResponse,
    QARequest,
    QAResponse,
    UploadResponse,
    UploadResultItem,
    WorkspaceCreate,
    WorkspaceOut,
)
from app.services.blindspot_engine import compute_selection_key, run_blindspot_analysis
from app.services.llm import GeminiClient
from app.services.parser import chunk_sections, parse_document
from app.services.qa_service import answer_with_gap_awareness
from app.services.vector_store import vector_store

router = APIRouter(prefix="/api")


def _get_workspace_or_404(db: Session, workspace_id: str) -> Workspace:
    ws = db.query(Workspace).filter(Workspace.id == workspace_id).first()
    if not ws:
        raise HTTPException(status_code=404, detail="Workspace not found")
    return ws


@router.get("/health", response_model=HealthResponse)
def health_check():
    return HealthResponse(
        status="ok",
        gemini_configured=bool(settings.gemini_api_key.strip()),
        gemini_model=settings.gemini_model,
        embedding_model=settings.gemini_embedding_model,
        chroma_chunks=vector_store.collection.count(),
    )


@router.get("/workspaces", response_model=List[WorkspaceOut])
def list_workspaces(db: Session = Depends(get_db)):
    workspaces = db.query(Workspace).order_by(Workspace.updated_at.desc()).all()
    out: List[WorkspaceOut] = []
    for ws in workspaces:
        doc_count = db.query(func.count(DocumentRecord.id)).filter(DocumentRecord.workspace_id == ws.id).scalar() or 0
        bs_count = db.query(func.count(BlindSpotRecord.id)).filter(BlindSpotRecord.workspace_id == ws.id).scalar() or 0
        out.append(
            WorkspaceOut(
                id=ws.id,
                name=ws.name,
                description=ws.description,
                document_count=doc_count,
                blindspot_count=bs_count,
                created_at=ws.created_at,
                updated_at=ws.updated_at,
            )
        )
    return out


@router.post("/workspaces", response_model=WorkspaceOut, status_code=201)
def create_workspace(payload: WorkspaceCreate, db: Session = Depends(get_db)):
    ws = Workspace(name=payload.name.strip(), description=payload.description.strip())
    db.add(ws)
    db.commit()
    db.refresh(ws)
    return WorkspaceOut(
        id=ws.id,
        name=ws.name,
        description=ws.description,
        document_count=0,
        blindspot_count=0,
        created_at=ws.created_at,
        updated_at=ws.updated_at,
    )


@router.delete("/workspaces/{workspace_id}")
def delete_workspace(workspace_id: str, db: Session = Depends(get_db)):
    ws = _get_workspace_or_404(db, workspace_id)
    vector_store.delete_workspace(workspace_id)
    db.delete(ws)
    db.commit()
    return {"deleted": True, "workspace_id": workspace_id}


@router.get("/workspaces/{workspace_id}/documents", response_model=List[DocumentOut])
def list_documents(workspace_id: str, db: Session = Depends(get_db)):
    _get_workspace_or_404(db, workspace_id)
    return (
        db.query(DocumentRecord)
        .filter(DocumentRecord.workspace_id == workspace_id)
        .order_by(DocumentRecord.created_at.desc())
        .all()
    )


@router.post("/workspaces/{workspace_id}/documents/upload", response_model=UploadResponse)
async def upload_documents(
    workspace_id: str,
    files: List[UploadFile] = File(...),
    x_gemini_api_key: Optional[str] = Header(default=None),
    x_gemini_model: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)

    try:
        llm = GeminiClient(api_key=x_gemini_api_key, model=x_gemini_model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    results: List[UploadResultItem] = []

    for upload in files:
        filename = upload.filename or "untitled"
        ext = Path(filename).suffix.lower() or ".txt"
        try:
            raw = await upload.read()
            if not raw:
                raise ValueError("Uploaded file is empty")

            content_hash = hashlib.sha256(raw).hexdigest()
            sections = parse_document(filename, raw)
            if not sections:
                raise ValueError("No readable text content could be extracted")

            chunks = chunk_sections(
                sections,
                chunk_size=settings.chunk_size,
                chunk_overlap=settings.chunk_overlap,
            )
            if not chunks:
                raise ValueError("Document produced zero chunks")

            # Replace existing document with same filename in this workspace
            existing = (
                db.query(DocumentRecord)
                .filter(
                    DocumentRecord.workspace_id == workspace_id,
                    DocumentRecord.filename == filename,
                )
                .first()
            )
            if existing:
                vector_store.delete_document(existing.id)
                db.delete(existing)
                db.flush()

            total_chars = sum(len(c.text) for c in chunks)
            doc = DocumentRecord(
                workspace_id=workspace_id,
                filename=filename,
                file_ext=ext,
                file_size=len(raw),
                content_hash=content_hash,
                status="indexing",
                chunk_count=0,
                char_count=total_chars,
            )
            db.add(doc)
            db.flush()

            indexed_count = vector_store.add_document_chunks(
                workspace_id=workspace_id,
                document_id=doc.id,
                filename=filename,
                chunks=chunks,
                llm=llm,
            )

            doc.chunk_count = indexed_count
            doc.status = "indexed"
            db.commit()
            db.refresh(doc)

            results.append(
                UploadResultItem(
                    filename=filename,
                    status="indexed",
                    document=DocumentOut.model_validate(doc),
                )
            )
        except Exception as exc:
            db.rollback()
            results.append(
                UploadResultItem(
                    filename=filename,
                    status="failed",
                    error=str(exc),
                )
            )

    return UploadResponse(workspace_id=workspace_id, results=results)


@router.delete("/workspaces/{workspace_id}/documents/{document_id}")
def delete_document(workspace_id: str, document_id: str, db: Session = Depends(get_db)):
    _get_workspace_or_404(db, workspace_id)
    doc = (
        db.query(DocumentRecord)
        .filter(
            DocumentRecord.id == document_id,
            DocumentRecord.workspace_id == workspace_id,
        )
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    vector_store.delete_document(doc.id)
    db.delete(doc)
    db.commit()
    return {"deleted": True, "document_id": document_id}


@router.post("/workspaces/{workspace_id}/analyze", response_model=AnalyzeResponse)
def analyze_workspace(
    workspace_id: str,
    payload: Optional[AnalyzeRequest] = Body(default=None),
    x_gemini_api_key: Optional[str] = Header(default=None),
    x_gemini_model: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)
    try:
        llm = GeminiClient(api_key=x_gemini_api_key, model=x_gemini_model)
        doc_ids = payload.document_ids if payload and payload.document_ids else None
        result = run_blindspot_analysis(
            workspace_id=workspace_id,
            db=db,
            llm=llm,
            document_ids=doc_ids,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return AnalyzeResponse(
        workspace_id=workspace_id,
        node_count=len(result["nodes"]),
        edge_count=len(result["edges"]),
        blindspot_count=len(result["blindspots"]),
        nodes=result["nodes"],
        edges=result["edges"],
        blindspots=result["blindspots"],
    )


def _parse_doc_ids(document_ids: Optional[str]) -> Optional[List[str]]:
    if not document_ids:
        return None
    ids = [d.strip() for d in document_ids.split(",") if d.strip()]
    return ids or None


@router.get("/workspaces/{workspace_id}/graph", response_model=GraphResponse)
def get_workspace_graph(
    workspace_id: str,
    document_ids: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)
    selection_key = compute_selection_key(db, workspace_id, _parse_doc_ids(document_ids))
    nodes = (
        db.query(GraphNode)
        .filter(
            GraphNode.workspace_id == workspace_id,
            GraphNode.selection_key == selection_key,
        )
        .all()
    )
    edges = (
        db.query(GraphEdge)
        .filter(
            GraphEdge.workspace_id == workspace_id,
            GraphEdge.selection_key == selection_key,
        )
        .all()
    )
    return GraphResponse(workspace_id=workspace_id, nodes=nodes, edges=edges)


@router.get("/workspaces/{workspace_id}/blindspots", response_model=List[BlindSpotOut])
def list_blindspots(
    workspace_id: str,
    document_ids: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)
    selection_key = compute_selection_key(db, workspace_id, _parse_doc_ids(document_ids))
    return (
        db.query(BlindSpotRecord)
        .filter(
            BlindSpotRecord.workspace_id == workspace_id,
            BlindSpotRecord.selection_key == selection_key,
        )
        .order_by(BlindSpotRecord.confidence.desc())
        .all()
    )


@router.patch("/workspaces/{workspace_id}/blindspots/{blindspot_id}", response_model=BlindSpotOut)
def update_blindspot_status(
    workspace_id: str,
    blindspot_id: str,
    payload: BlindSpotStatusUpdate,
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)
    bs = (
        db.query(BlindSpotRecord)
        .filter(
            BlindSpotRecord.id == blindspot_id,
            BlindSpotRecord.workspace_id == workspace_id,
        )
        .first()
    )
    if not bs:
        raise HTTPException(status_code=404, detail="BlindSpot not found")
    bs.status = payload.status
    db.commit()
    db.refresh(bs)
    return bs


@router.get("/workspaces/{workspace_id}/export", response_class=PlainTextResponse)
def export_audit_report(
    workspace_id: str,
    document_ids: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    ws = _get_workspace_or_404(db, workspace_id)
    selection_key = compute_selection_key(db, workspace_id, _parse_doc_ids(document_ids))
    nodes = (
        db.query(GraphNode)
        .filter(
            GraphNode.workspace_id == workspace_id,
            GraphNode.selection_key == selection_key,
        )
        .all()
    )
    edges = (
        db.query(GraphEdge)
        .filter(
            GraphEdge.workspace_id == workspace_id,
            GraphEdge.selection_key == selection_key,
        )
        .all()
    )
    gaps = (
        db.query(BlindSpotRecord)
        .filter(
            BlindSpotRecord.workspace_id == workspace_id,
            BlindSpotRecord.selection_key == selection_key,
        )
        .order_by(BlindSpotRecord.confidence.desc())
        .all()
    )

    lines = [
        f"# BlindSpotRAG Audit Report — {ws.name}",
        "",
        ws.description or "Domain-agnostic knowledge gap & dependency audit.",
        "",
        f"- **Extracted Entities:** {len(nodes)}",
        f"- **Extracted Dependencies:** {len(edges)}",
        f"- **Detected Blind Spots:** {len(gaps)}",
        "",
        "## Detected Blind Spots",
        "",
    ]
    if not gaps:
        lines.append("_No blind spots detected yet. Run analysis first._")
    for idx, g in enumerate(gaps, start=1):
        lines.extend(
            [
                f"### {idx}. {g.title}",
                f"- **Severity:** {g.severity.upper()} | **Confidence:** {int(g.confidence * 100)}% | **Type:** `{g.gap_type}` | **Status:** {g.status}",
                f"- **Verification Question:** {g.question}",
                f"- **Why It Matters:** {g.description}",
                f"- **Evidence Found:** {g.evidence_found}",
                f"- **Missing Aspect:** {g.missing_aspect}",
                f"- **Suggested Action:** {g.suggested_action}",
                "",
            ]
        )

    lines.extend(["## Extracted Relationships", ""])
    for e in edges:
        lines.append(f"- **{e.source_node}** --[{e.relation}]--> **{e.target_node}** ({e.evidence})")

    return PlainTextResponse(content="\n".join(lines), media_type="text/markdown")


@router.post("/workspaces/{workspace_id}/qa", response_model=QAResponse)
def ask_gap_aware_qa(
    workspace_id: str,
    payload: QARequest,
    x_gemini_api_key: Optional[str] = Header(default=None),
    x_gemini_model: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
):
    _get_workspace_or_404(db, workspace_id)
    try:
        llm = GeminiClient(api_key=x_gemini_api_key, model=x_gemini_model)
        result = answer_with_gap_awareness(
            workspace_id=workspace_id,
            question=payload.question,
            db=db,
            llm=llm,
            document_ids=payload.document_ids or None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return QAResponse(**result)
