from dataclasses import dataclass
import io
import json
from pathlib import Path
import re
from typing import List

from docx import Document as DocxDocument
from pypdf import PdfReader
import yaml


@dataclass
class TextSection:
    section: str
    content: str


@dataclass
class TextChunk:
    chunk_index: int
    section: str
    text: str


TEXT_EXTENSIONS = {
    ".txt",
    ".md",
    ".markdown",
    ".rst",
    ".log",
    ".csv",
    ".tsv",
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".java",
    ".go",
    ".rs",
    ".cpp",
    ".c",
    ".h",
    ".cs",
    ".sql",
    ".sh",
    ".ps1",
    ".env",
    ".ini",
    ".toml",
    ".xml",
    ".html",
    ".htm",
}


def _decode_bytes(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _parse_pdf(raw: bytes) -> List[TextSection]:
    reader = PdfReader(io.BytesIO(raw))
    sections: List[TextSection] = []
    for idx, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if text:
            sections.append(TextSection(section=f"Page {idx}", content=text))
    return sections


def _parse_docx(raw: bytes) -> List[TextSection]:
    doc = DocxDocument(io.BytesIO(raw))
    sections: List[TextSection] = []
    current_heading = "Document"
    buffer: List[str] = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if not text:
            continue
        style_name = (para.style.name or "").lower() if para.style else ""
        if style_name.startswith("heading"):
            if buffer:
                sections.append(TextSection(section=current_heading, content="\n".join(buffer)))
                buffer = []
            current_heading = text[:120]
        else:
            buffer.append(text)

    for table in doc.tables:
        rows = []
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            if any(cells):
                rows.append(" | ".join(cells))
        if rows:
            buffer.append("\n".join(rows))

    if buffer:
        sections.append(TextSection(section=current_heading, content="\n".join(buffer)))
    return sections


def _parse_markdown(text: str) -> List[TextSection]:
    sections: List[TextSection] = []
    current_heading = "Overview"
    buffer: List[str] = []

    for line in text.splitlines():
        match = re.match(r"^(#{1,6})\s+(.+)$", line.strip())
        if match:
            if buffer:
                body = "\n".join(buffer).strip()
                if body:
                    sections.append(TextSection(section=current_heading, content=body))
                buffer = []
            current_heading = match.group(2).strip()[:120]
        else:
            buffer.append(line)

    if buffer:
        body = "\n".join(buffer).strip()
        if body:
            sections.append(TextSection(section=current_heading, content=body))
    return sections


def parse_document(filename: str, raw: bytes) -> List[TextSection]:
    """Extract structured sections from any supported document format."""
    ext = Path(filename).suffix.lower()

    if ext == ".pdf":
        return _parse_pdf(raw)

    if ext == ".docx":
        return _parse_docx(raw)

    text = _decode_bytes(raw).strip()
    if not text:
        return []

    if ext in {".md", ".markdown"}:
        return _parse_markdown(text)

    if ext == ".json":
        try:
            parsed = json.loads(text)
            pretty = json.dumps(parsed, indent=2, ensure_ascii=False)
            return [TextSection(section=filename, content=pretty)]
        except json.JSONDecodeError:
            return [TextSection(section=filename, content=text)]

    if ext in {".yaml", ".yml"}:
        try:
            parsed = yaml.safe_load(text)
            pretty = yaml.safe_dump(parsed, sort_keys=False, allow_unicode=True)
            return [TextSection(section=filename, content=pretty)]
        except yaml.YAMLError:
            return [TextSection(section=filename, content=text)]

    if ext in TEXT_EXTENSIONS or not ext:
        return [TextSection(section=filename, content=text)]

    # Fallback: treat unknown text-readable files gracefully if mostly printable
    printable_ratio = sum(1 for ch in text[:2000] if ch.isprintable() or ch in "\n\r\t") / max(1, min(len(text), 2000))
    if printable_ratio >= 0.85:
        return [TextSection(section=filename, content=text)]

    raise ValueError(f"Unsupported binary file format '{ext or 'unknown'}' for {filename}")


def chunk_sections(
    sections: List[TextSection],
    chunk_size: int = 1000,
    chunk_overlap: int = 200,
) -> List[TextChunk]:
    """Split extracted sections into overlapping chunks while preserving section context."""
    chunks: List[TextChunk] = []
    idx = 0

    for sec in sections:
        content = re.sub(r"\n{3,}", "\n\n", sec.content).strip()
        if not content:
            continue

        if len(content) <= chunk_size:
            chunks.append(TextChunk(chunk_index=idx, section=sec.section, text=content))
            idx += 1
            continue

        start = 0
        min_step = max(1, chunk_size - chunk_overlap)
        while start < len(content):
            raw_end = min(len(content), start + chunk_size)
            end = raw_end

            # Snap end to a clean whitespace/newline boundary if not at EOF
            if raw_end < len(content):
                boundary = max(
                    content.rfind("\n", start + min_step // 2, raw_end),
                    content.rfind(" ", start + min_step // 2, raw_end),
                )
                if boundary > start:
                    end = boundary

            slice_text = content[start:end].strip()
            if slice_text:
                chunks.append(TextChunk(chunk_index=idx, section=sec.section, text=slice_text))
                idx += 1
            if end >= len(content):
                break

            next_start = max(start + 1, end - chunk_overlap)
            # Snap next_start forward to avoid starting mid-word
            if next_start < len(content) and next_start > 0 and not content[next_start - 1].isspace():
                ws = content.find(" ", next_start, min(len(content), next_start + 40))
                if ws != -1:
                    next_start = ws + 1
            start = next_start

    return chunks
