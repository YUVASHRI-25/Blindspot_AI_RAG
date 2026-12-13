from concurrent.futures import ThreadPoolExecutor
import json
import re
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.db import BlindSpotRecord, DocumentRecord, GraphEdge, GraphNode
from app.services.llm import GeminiClient
from app.services.vector_store import vector_store


def _safe_json_loads(raw: str) -> Any:
    """Parse JSON from LLM output, stripping markdown fences if present."""
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned)


def _fetch_workspace_chunks(
    workspace_id: str,
    document_ids: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Load stored chunks for a workspace (optionally filtered by document_ids) from ChromaDB."""
    where_filter: Dict[str, Any] = {"workspace_id": workspace_id}
    if document_ids:
        where_filter = {
            "$and": [
                {"workspace_id": workspace_id},
                {"document_id": {"$in": document_ids}},
            ]
        }
    raw = vector_store.collection.get(
        where=where_filter,
        include=["documents", "metadatas"],
    )
    items: List[Dict[str, Any]] = []
    for text, meta in zip(raw.get("documents", []), raw.get("metadatas", [])):
        items.append({"text": text, "metadata": meta or {}})

    items.sort(
        key=lambda x: (
            str(x["metadata"].get("filename", "")),
            int(x["metadata"].get("chunk_index", 0)),
        )
    )
    return items


def _extract_graph_from_chunks(
    chunks: List[Dict[str, Any]],
    llm: GeminiClient,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Stage 1: Extract domain-agnostic entities/components and dependencies."""
    nodes_by_key: Dict[str, Dict[str, Any]] = {}
    edges_by_key: Dict[Tuple[str, str, str], Dict[str, Any]] = {}

    batch_size = 10
    for i in range(0, len(chunks), batch_size):
        batch = chunks[i : i + batch_size]
        context_block = "\n\n".join(
            f"[{c['metadata'].get('filename', 'doc')} | {c['metadata'].get('section', 'section')}]\n{c['text']}"
            for c in batch
        )

        prompt = f"""You are a domain-agnostic systems & knowledge analyst.
Analyze the following document excerpts and extract:
1. Key entities/components/processes/policies/roles ("nodes").
2. Direct relationships, dependencies, handoffs, or rules between them ("edges").

Works for ANY domain (software, resume/skills, healthcare, legal, industrial, business).
Return ONLY valid JSON with this exact schema:
{{
  "nodes": [
    {{
      "name": "Short canonical name",
      "node_type": "component|process|policy|role|data|skill|entity",
      "description": "1-sentence summary of what it does or represents"
    }}
  ],
  "edges": [
    {{
      "source": "Exact node name",
      "target": "Exact node name",
      "relation": "short_verb_or_relationship",
      "evidence": "Brief quote or fact from the text",
      "strength": 0.9
    }}
  ]
}}

Document excerpts:
{context_block}
"""
        try:
            parsed = _safe_json_loads(llm.generate_json(prompt, temperature=0.1))
        except Exception as exc:
            raise ValueError(f"Graph extraction failed: {exc}") from exc

        batch_doc_ids = sorted(
            {str(c["metadata"].get("document_id", "")) for c in batch if c["metadata"].get("document_id")}
        )

        for n in parsed.get("nodes", []):
            name = str(n.get("name", "")).strip()
            if not name:
                continue
            key = name.lower()
            if key not in nodes_by_key:
                nodes_by_key[key] = {
                    "name": name,
                    "node_type": str(n.get("node_type", "entity")).strip()[:64] or "entity",
                    "description": str(n.get("description", "")).strip(),
                    "source_doc_ids": set(batch_doc_ids),
                }
            else:
                nodes_by_key[key]["source_doc_ids"].update(batch_doc_ids)
                if len(str(n.get("description", ""))) > len(nodes_by_key[key]["description"]):
                    nodes_by_key[key]["description"] = str(n.get("description", "")).strip()

        for e in parsed.get("edges", []):
            src = str(e.get("source", "")).strip()
            tgt = str(e.get("target", "")).strip()
            rel = str(e.get("relation", "")).strip() or "relates_to"
            if not src or not tgt or src.lower() == tgt.lower():
                continue
            for endpoint in (src, tgt):
                ek = endpoint.lower()
                if ek not in nodes_by_key:
                    nodes_by_key[ek] = {
                        "name": endpoint,
                        "node_type": "entity",
                        "description": "",
                        "source_doc_ids": set(batch_doc_ids),
                    }

            ekey = (src.lower(), tgt.lower(), rel.lower())
            strength = float(e.get("strength", 0.8) or 0.8)
            strength = max(0.1, min(1.0, strength))
            if ekey not in edges_by_key:
                edges_by_key[ekey] = {
                    "source_node": nodes_by_key[src.lower()]["name"],
                    "target_node": nodes_by_key[tgt.lower()]["name"],
                    "relation": rel[:120],
                    "evidence": str(e.get("evidence", "")).strip(),
                    "strength": strength,
                }

    nodes = [
        {
            "name": v["name"],
            "node_type": v["node_type"],
            "description": v["description"],
            "source_doc_ids": sorted(v["source_doc_ids"]),
        }
        for v in nodes_by_key.values()
    ]
    edges = list(edges_by_key.values())
    return nodes, edges


def _generate_gap_hypotheses(
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
    llm: GeminiClient,
) -> List[Dict[str, Any]]:
    """Stage 2: Generate suspected knowledge gaps from the extracted graph."""
    if not nodes:
        return []

    graph_summary = {
        "nodes": [
            {"name": n["name"], "type": n["node_type"], "description": n["description"]}
            for n in nodes[:60]
        ],
        "edges": [
            {
                "source": e["source_node"],
                "target": e["target_node"],
                "relation": e["relation"],
                "evidence": e["evidence"],
            }
            for e in edges[:80]
        ],
    }

    prompt = f"""You are BlindSpotRAG's Knowledge-Gap Hypothesis Engine.
Given the extracted entity & dependency graph of a knowledge base (any domain), identify the most important **potentially missing knowledge, undocumented interactions, failure/edge scenarios, or unanswered dependencies**.

Focus on:
1. "missing_failure_mode": When A succeeds/runs and B fails, times out, or rejects—what happens?
2. "unanswered_dependency": A depends on or references B, but the interface, constraints, ownership, or criteria are unspecified.
3. "missing_transition": A handoff, state change, or lifecycle step between two entities is undocumented.
4. "orphaned_component": An entity is mentioned without explaining how it integrates, is verified, or is maintained.

Return ONLY valid JSON:
{{
  "hypotheses": [
    {{
      "title": "Short descriptive title of the suspected gap",
      "gap_type": "missing_failure_mode|unanswered_dependency|missing_transition|orphaned_component",
      "description": "Why this interaction/detail is expected based on the graph",
      "question": "Specific question to verify against the knowledge base",
      "verification_query": "Search query keywords to check if the docs actually cover this",
      "severity": "critical|high|medium|low",
      "graph_expectation_score": 0.85
    }}
  ]
}}

Generate between 4 and 10 high-value, concrete hypotheses specific to this graph (no generic filler).

Extracted Graph:
{json.dumps(graph_summary, ensure_ascii=False)}
"""
    try:
        parsed = _safe_json_loads(llm.generate_json(prompt, temperature=0.2))
        return list(parsed.get("hypotheses", []))
    except Exception as exc:
        raise ValueError(f"Hypothesis generation failed: {exc}") from exc


def _verify_hypothesis_with_retrieval(
    workspace_id: str,
    hypothesis: Dict[str, Any],
    llm: GeminiClient,
    document_ids: Optional[List[str]] = None,
) -> Dict[str, Any] | None:
    """Stages 3 & 4: Targeted retrieval verification + confidence scoring."""
    query = str(hypothesis.get("verification_query") or hypothesis.get("question") or "").strip()
    if not query:
        return None

    hits = vector_store.query_workspace(
        workspace_id=workspace_id,
        query_text=query,
        llm=llm,
        top_k=5,
        document_ids=document_ids,
    )

    max_sim = max((h["similarity"] for h in hits), default=0.0)
    evidence_snippets = "\n\n".join(
        f"[{h['metadata'].get('filename', 'doc')} | {h['metadata'].get('section', 'section')} | sim={h['similarity']}]\n{h['text']}"
        for h in hits
    )

    verify_prompt = f"""You are verifying whether a suspected knowledge gap is TRULY missing from the documents.

Suspected Gap Title: {hypothesis.get('title')}
Question to Check: {hypothesis.get('question')}

Top Retrieved Chunks from the Knowledge Base:
{evidence_snippets if evidence_snippets else "(No chunks retrieved)"}

Decide strictly from the retrieved chunks:
- If the retrieved chunks clearly and completely answer the question, set "is_gap": false.
- If the retrieved chunks do NOT answer it, or only mention the topics separately without explaining the interaction/detail, set "is_gap": true.

Return ONLY valid JSON:
{{
  "is_gap": true,
  "gap_certainty": 0.88,
  "evidence_found": "Brief summary of what the docs DO say (or 'No relevant coverage found')",
  "missing_aspect": "Exact detail or interaction that is missing",
  "suggested_action": "Concrete documentation or verification action to close this blind spot"
}}
"""
    try:
        verdict = _safe_json_loads(llm.generate_json(verify_prompt, temperature=0.1))
    except Exception:
        return None

    if not verdict.get("is_gap", True):
        return None

    graph_score = max(0.1, min(1.0, float(hypothesis.get("graph_expectation_score", 0.75) or 0.75)))
    llm_certainty = max(0.1, min(1.0, float(verdict.get("gap_certainty", 0.75) or 0.75)))
    retrieval_gap_signal = max(0.1, min(1.0, 1.0 - (max_sim * 0.6)))

    confidence = round(
        (0.35 * graph_score) + (0.25 * retrieval_gap_signal) + (0.40 * llm_certainty),
        3,
    )

    severity = str(hypothesis.get("severity", "medium")).lower()
    if severity not in {"critical", "high", "medium", "low"}:
        severity = "medium"

    gap_type = str(hypothesis.get("gap_type", "unanswered_dependency")).lower()
    if gap_type not in {
        "missing_failure_mode",
        "unanswered_dependency",
        "missing_transition",
        "orphaned_component",
    }:
        gap_type = "unanswered_dependency"

    return {
        "title": str(hypothesis.get("title", "Undocumented interaction"))[:255],
        "gap_type": gap_type,
        "description": str(hypothesis.get("description", "")).strip(),
        "question": str(hypothesis.get("question", "")).strip(),
        "confidence": confidence,
        "severity": severity,
        "evidence_found": str(verdict.get("evidence_found", "")).strip(),
        "missing_aspect": str(verdict.get("missing_aspect", "")).strip(),
        "suggested_action": str(verdict.get("suggested_action", "")).strip(),
    }


def compute_selection_key(
    db: Session,
    workspace_id: str,
    document_ids: Optional[List[str]] = None,
) -> str:
    """Return canonical sorted key for a workspace's selected document_ids."""
    if document_ids:
        return ",".join(sorted({d.strip() for d in document_ids if d and d.strip()}))
    all_ids = [
        row[0]
        for row in db.query(DocumentRecord.id)
        .filter(DocumentRecord.workspace_id == workspace_id)
        .all()
    ]
    return ",".join(sorted(all_ids))


def run_blindspot_analysis(
    workspace_id: str,
    db: Session,
    llm: GeminiClient,
    document_ids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Run full 4-stage BlindSpot discovery and persist results in SQLite."""
    doc_count = db.query(DocumentRecord).filter(DocumentRecord.workspace_id == workspace_id).count()
    if doc_count == 0:
        raise ValueError("Upload and index at least one document before running BlindSpot analysis.")

    selection_key = compute_selection_key(db, workspace_id, document_ids)
    chunks = _fetch_workspace_chunks(workspace_id, document_ids=document_ids)
    if not chunks:
        raise ValueError("No indexed chunks found for the selected document(s).")

    # Run all LLM + ChromaDB work BEFORE opening SQLite write transaction
    nodes, edges = _extract_graph_from_chunks(chunks, llm)
    hypotheses = _generate_gap_hypotheses(nodes, edges, llm)

    verified_gaps: List[Dict[str, Any]] = []
    if hypotheses:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for verified in pool.map(
                lambda h: _verify_hypothesis_with_retrieval(
                    workspace_id, h, llm, document_ids=document_ids
                ),
                hypotheses,
            ):
                if verified:
                    verified_gaps.append(verified)

    # Short atomic SQLite write transaction (scoped to this selection_key)
    db.query(GraphNode).filter(
        GraphNode.workspace_id == workspace_id,
        GraphNode.selection_key == selection_key,
    ).delete()
    db.query(GraphEdge).filter(
        GraphEdge.workspace_id == workspace_id,
        GraphEdge.selection_key == selection_key,
    ).delete()
    db.query(BlindSpotRecord).filter(
        BlindSpotRecord.workspace_id == workspace_id,
        BlindSpotRecord.selection_key == selection_key,
    ).delete()
    db.flush()

    node_rows: List[GraphNode] = []
    for n in nodes:
        row = GraphNode(
            workspace_id=workspace_id,
            name=n["name"][:200],
            node_type=n["node_type"],
            description=n["description"],
            source_doc_ids=json.dumps(n["source_doc_ids"]),
            selection_key=selection_key,
        )
        db.add(row)
        node_rows.append(row)

    edge_rows: List[GraphEdge] = []
    for e in edges:
        row = GraphEdge(
            workspace_id=workspace_id,
            source_node=e["source_node"][:200],
            target_node=e["target_node"][:200],
            relation=e["relation"],
            evidence=e["evidence"],
            strength=e["strength"],
            selection_key=selection_key,
        )
        db.add(row)
        edge_rows.append(row)

    blindspot_rows: List[BlindSpotRecord] = []
    for verified in verified_gaps:
        bs = BlindSpotRecord(
            workspace_id=workspace_id,
            title=verified["title"],
            gap_type=verified["gap_type"],
            description=verified["description"],
            question=verified["question"],
            confidence=verified["confidence"],
            severity=verified["severity"],
            evidence_found=verified["evidence_found"],
            missing_aspect=verified["missing_aspect"],
            suggested_action=verified["suggested_action"],
            status="open",
            selection_key=selection_key,
        )
        db.add(bs)
        blindspot_rows.append(bs)

    db.commit()
    for row in node_rows + edge_rows + blindspot_rows:
        db.refresh(row)

    return {
        "nodes": node_rows,
        "edges": edge_rows,
        "blindspots": sorted(blindspot_rows, key=lambda b: b.confidence, reverse=True),
    }
