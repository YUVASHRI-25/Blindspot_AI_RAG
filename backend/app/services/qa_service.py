import json
import re
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.db import BlindSpotRecord
from app.services.llm import GeminiClient
from app.services.vector_store import vector_store


def _safe_json_loads(raw: str) -> Any:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned)


def answer_with_gap_awareness(
    workspace_id: str,
    question: str,
    db: Session,
    llm: GeminiClient,
    document_ids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Answer a question from ChromaDB while explicitly surfacing missing knowledge/blind spots."""
    hits = vector_store.query_workspace(
        workspace_id=workspace_id,
        query_text=question,
        llm=llm,
        top_k=6,
        document_ids=document_ids,
    )

    open_gaps = (
        db.query(BlindSpotRecord)
        .filter(
            BlindSpotRecord.workspace_id == workspace_id,
            BlindSpotRecord.status == "open",
        )
        .order_by(BlindSpotRecord.confidence.desc())
        .limit(15)
        .all()
    )

    context_block = "\n\n".join(
        f"[{h['metadata'].get('filename', 'doc')} | {h['metadata'].get('section', 'section')} | sim={h['similarity']}]\n{h['text']}"
        for h in hits
    )

    gaps_block = "\n".join(
        f"- ({g.severity}, conf={g.confidence}) {g.title}: {g.missing_aspect}"
        for g in open_gaps
    )

    prompt = f"""You are BlindSpotRAG's Gap-Aware Q&A assistant.
Answer the user's question ONLY using the retrieved document excerpts below.
Never invent or assume undocumented behavior. If parts of the question are NOT covered in the excerpts, explicitly state what is missing.

User Question: {question}

Retrieved Excerpts:
{context_block if context_block else "(No documents indexed)"}

Known Open Blind Spots in this Workspace:
{gaps_block if gaps_block else "(None analyzed yet)"}

Return ONLY valid JSON:
{{
  "answer": "Clear, grounded answer citing filenames/sections where relevant, and explicitly calling out any missing information.",
  "coverage_status": "covered|partial|blindspot",
  "missing_details": ["List of specific aspects of the question not answered by the documents"]
}}
"""
    try:
        parsed = _safe_json_loads(llm.generate_json(prompt, temperature=0.1))
    except Exception:
        parsed = {
            "answer": llm.generate_text(
                f"Answer strictly from context, and state clearly what is missing:\n\nContext:\n{context_block}\n\nQuestion: {question}"
            ),
            "coverage_status": "partial" if hits else "blindspot",
            "missing_details": [],
        }

    citations = [
        {
            "filename": str(h["metadata"].get("filename", "unknown")),
            "section": str(h["metadata"].get("section", "section")),
            "similarity": h["similarity"],
            "excerpt": h["text"][:260],
        }
        for h in hits
    ]

    q_lower = question.lower()
    related_gaps: List[BlindSpotRecord] = []
    for g in open_gaps:
        words = [w for w in re.findall(r"[a-z0-9]{4,}", f"{g.title} {g.question}".lower())]
        if any(w in q_lower for w in words):
            related_gaps.append(g)

    coverage = str(parsed.get("coverage_status", "partial")).lower()
    if coverage not in {"covered", "partial", "blindspot"}:
        coverage = "partial"

    return {
        "answer": str(parsed.get("answer", "")).strip(),
        "coverage_status": coverage,
        "missing_details": [str(m) for m in parsed.get("missing_details", [])],
        "citations": citations,
        "related_blindspots": related_gaps[:5],
    }
