# BlindSpotRAG — Discovering Missing Knowledge in Complex Systems

**BlindSpotRAG** is a domain-agnostic RAG system that goes beyond retrieving existing facts: it systematically discovers **undocumented dependencies, missing failure modes, and knowledge gaps** across any set of documents.

---

## Architecture Overview

1. **Universal Document Ingestion (`backend/app/services/parser.py`)**
   - Supports `.pdf`, `.docx`, `.md`, `.txt`, `.csv`, `.json`, `.yaml`/`.yml`, and common source/config files.
   - Extracts section/page-aware text and splits at word/newline boundaries with configurable overlap.

2. **Dual Persistence Layer**
   - **SQLite (`backend/data/blindspot.db`, `backend/app/db.py`):** Stores workspaces, document metadata, extracted entity/dependency graphs (`GraphNode`, `GraphEdge`), and detected blind spots (`BlindSpotRecord`) with WAL mode and per-selection (`selection_key`) persistence.
   - **ChromaDB (`backend/data/chroma/`, `backend/app/services/vector_store.py`):** Stores chunk text and `gemini-embedding-001` vector embeddings partitioned by `workspace_id` and filterable by `document_ids`.

3. **4-Stage BlindSpot Discovery Engine (`backend/app/services/blindspot_engine.py`)**
   - **Stage 1 — Entity & Dependency Extraction:** Extracts domain-agnostic entities and relationships across all documents in a workspace.
   - **Stage 2 — Gap Hypothesis Generation:** Identifies suspected `missing_failure_mode`, `unanswered_dependency`, `missing_transition`, and `orphaned_component` gaps.
   - **Stage 3 — Targeted Verification Retrieval:** Queries ChromaDB in parallel (`ThreadPoolExecutor`) for each hypothesis to verify whether the knowledge base actually covers it.
   - **Stage 4 — Confidence-Aware Scoring:** Combines graph expectation, retrieval coverage drop-off, and LLM verification certainty into a `0–100%` confidence score.

4. **Gap-Aware Q&A & Audit Export (`backend/app/services/qa_service.py`)**
   - Answers questions strictly from retrieved ChromaDB chunks with source citations and explicit `covered` / `partial` / `blindspot` coverage status.
   - Exports a Markdown engineering audit report (`GET /api/workspaces/{id}/export`).

5. **React + TypeScript Frontend (`frontend/`)**
   - **Documents & Ingestion:** Workspace management, drag-and-drop multi-file uploader, and per-document checkboxes to scope analysis & Q&A to selected files (with automatic switching between already-analyzed selections).
   - **System Dependency Map:** Interactive SVG entity/relationship graph and inspector.
   - **BlindSpot Explorer:** Filterable gap list, confidence bars, status tracking (`open` / `resolved` / `dismissed`), and `.md` export.
   - **Gap-Aware Q&A:** Grounded Q&A interface with citations and missing-detail callouts.

---

## Setup & Run

### 1. Backend (FastAPI)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
copy .env.example .env
```

Edit `backend/.env` and set your Gemini API key:

```env
GEMINI_API_KEY=your_api_key_here
GEMINI_MODEL=gemini-4-hydrogen
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

Start the backend:

```powershell
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend (React + Vite)

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 5173
```

Open **http://127.0.0.1:5173** in your browser.

---

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health, model config, and ChromaDB chunk count |
| `GET/POST` | `/api/workspaces` | List or create workspaces |
| `POST` | `/api/workspaces/{id}/documents/upload` | Upload & index documents |
| `POST` | `/api/workspaces/{id}/analyze` | Run 4-stage BlindSpot Discovery (optional `document_ids`) |
| `GET` | `/api/workspaces/{id}/graph` | Fetch extracted nodes and edges (optional `?document_ids=`) |
| `GET` | `/api/workspaces/{id}/blindspots` | List detected blind spots (optional `?document_ids=`) |
| `PATCH` | `/api/workspaces/{id}/blindspots/{gap_id}` | Update gap status (`open`/`resolved`/`dismissed`) |
| `GET` | `/api/workspaces/{id}/export` | Download Markdown audit report (optional `?document_ids=`) |
| `POST` | `/api/workspaces/{id}/qa` | Ask Gap-Aware Q&A (optional `document_ids`) |
