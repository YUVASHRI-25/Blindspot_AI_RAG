from datetime import datetime, timezone
import uuid
from sqlalchemy import (
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    create_engine,
    event,
    text,
)
from sqlalchemy.orm import declarative_base, relationship, sessionmaker

from app.config import settings

settings.ensure_storage_dirs()

engine = create_engine(
    f"sqlite:///{settings.sqlite_path}",
    connect_args={"check_same_thread": False, "timeout": 30},
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragma(dbapi_connection, _connection_record):
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL;")
    cursor.execute("PRAGMA busy_timeout=30000;")
    cursor.close()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _uuid() -> str:
    return str(uuid.uuid4())


class Workspace(Base):
    """Logical project container holding documents, graph, and blind spots."""

    __tablename__ = "workspaces"

    id = Column(String(36), primary_key=True, default=_uuid)
    name = Column(String(120), nullable=False)
    description = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    documents = relationship("DocumentRecord", back_populates="workspace", cascade="all, delete-orphan")
    nodes = relationship("GraphNode", back_populates="workspace", cascade="all, delete-orphan")
    edges = relationship("GraphEdge", back_populates="workspace", cascade="all, delete-orphan")
    blindspots = relationship("BlindSpotRecord", back_populates="workspace", cascade="all, delete-orphan")


class DocumentRecord(Base):
    """Metadata for an uploaded document; embeddings live in ChromaDB."""

    __tablename__ = "documents"

    id = Column(String(36), primary_key=True, default=_uuid)
    workspace_id = Column(String(36), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    filename = Column(String(255), nullable=False)
    file_ext = Column(String(32), nullable=False)
    file_size = Column(Integer, nullable=False, default=0)
    content_hash = Column(String(64), nullable=False, index=True)
    status = Column(String(32), nullable=False, default="indexed")
    chunk_count = Column(Integer, nullable=False, default=0)
    char_count = Column(Integer, nullable=False, default=0)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    workspace = relationship("Workspace", back_populates="documents")


class GraphNode(Base):
    """Extracted entity/component/process node in a workspace."""

    __tablename__ = "graph_nodes"

    id = Column(String(36), primary_key=True, default=_uuid)
    workspace_id = Column(String(36), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(200), nullable=False)
    node_type = Column(String(64), nullable=False, default="component")
    description = Column(Text, default="")
    source_doc_ids = Column(Text, default="[]")
    selection_key = Column(Text, nullable=False, default="", index=True)

    workspace = relationship("Workspace", back_populates="nodes")


class GraphEdge(Base):
    """Extracted dependency or interaction between two nodes."""

    __tablename__ = "graph_edges"

    id = Column(String(36), primary_key=True, default=_uuid)
    workspace_id = Column(String(36), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    source_node = Column(String(200), nullable=False)
    target_node = Column(String(200), nullable=False)
    relation = Column(String(120), nullable=False)
    evidence = Column(Text, default="")
    strength = Column(Float, default=1.0)
    selection_key = Column(Text, nullable=False, default="", index=True)

    workspace = relationship("Workspace", back_populates="edges")


class BlindSpotRecord(Base):
    """Detected knowledge gap with verification evidence and confidence score."""

    __tablename__ = "blindspots"

    id = Column(String(36), primary_key=True, default=_uuid)
    workspace_id = Column(String(36), ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    gap_type = Column(String(64), nullable=False)
    description = Column(Text, nullable=False)
    question = Column(Text, nullable=False)
    confidence = Column(Float, nullable=False, default=0.0)
    severity = Column(String(32), nullable=False, default="medium")
    evidence_found = Column(Text, default="")
    missing_aspect = Column(Text, default="")
    suggested_action = Column(Text, default="")
    status = Column(String(32), nullable=False, default="open")
    selection_key = Column(Text, nullable=False, default="", index=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    workspace = relationship("Workspace", back_populates="blindspots")


def init_db() -> None:
    Base.metadata.create_all(bind=engine)
    with engine.begin() as conn:
        for table in ("graph_nodes", "graph_edges", "blindspots"):
            cols = [row[1] for row in conn.execute(text(f"PRAGMA table_info({table})")).fetchall()]
            if "selection_key" not in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN selection_key TEXT NOT NULL DEFAULT ''"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
