from typing import Any, Dict, List, Optional
import chromadb

from app.config import settings
from app.services.llm import GeminiClient
from app.services.parser import TextChunk


class VectorStore:
    """Persistent ChromaDB store for document chunk embeddings."""

    COLLECTION_NAME = "blindspot_chunks"

    def __init__(self) -> None:
        settings.ensure_storage_dirs()
        self.client = chromadb.PersistentClient(path=settings.chroma_path)
        self.collection = self.client.get_or_create_collection(
            name=self.COLLECTION_NAME,
            metadata={"hnsw:space": "cosine"},
        )

    def add_document_chunks(
        self,
        workspace_id: str,
        document_id: str,
        filename: str,
        chunks: List[TextChunk],
        llm: GeminiClient,
    ) -> int:
        if not chunks:
            return 0

        texts = [c.text for c in chunks]
        embeddings = llm.embed_texts(texts)

        ids = [f"{document_id}::{c.chunk_index}" for c in chunks]
        metadatas: List[Dict[str, Any]] = [
            {
                "workspace_id": workspace_id,
                "document_id": document_id,
                "filename": filename,
                "section": c.section,
                "chunk_index": c.chunk_index,
            }
            for c in chunks
        ]

        self.collection.upsert(
            ids=ids,
            embeddings=embeddings,
            documents=texts,
            metadatas=metadatas,
        )
        return len(chunks)

    def query_workspace(
        self,
        workspace_id: str,
        query_text: str,
        llm: GeminiClient,
        top_k: int = 6,
        document_ids: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        query_embedding = llm.embed_texts([query_text])[0]
        where_filter: Dict[str, Any] = {"workspace_id": workspace_id}
        if document_ids:
            where_filter = {
                "$and": [
                    {"workspace_id": workspace_id},
                    {"document_id": {"$in": document_ids}},
                ]
            }
        results = self.collection.query(
            query_embeddings=[query_embedding],
            n_results=top_k,
            where=where_filter,
            include=["documents", "metadatas", "distances"],
        )

        docs = results.get("documents", [[]])[0]
        metas = results.get("metadatas", [[]])[0]
        distances = results.get("distances", [[]])[0]

        hits: List[Dict[str, Any]] = []
        for text, meta, dist in zip(docs, metas, distances):
            similarity = max(0.0, min(1.0, 1.0 - float(dist)))
            hits.append(
                {
                    "text": text,
                    "metadata": meta,
                    "similarity": round(similarity, 4),
                }
            )
        return hits

    def delete_document(self, document_id: str) -> None:
        self.collection.delete(where={"document_id": document_id})

    def delete_workspace(self, workspace_id: str) -> None:
        self.collection.delete(where={"workspace_id": workspace_id})


vector_store = VectorStore()
