#!/usr/bin/env python3
"""
FilemanDAL Offline Study Searcher — Python + SQLite FTS5 Indexer.

Indexes organized lecture slides, textbooks, and past-question PDFs into a local
SQLite FTS5 full-text index with incremental mtime/size diffing, BM25 ranking,
and page-level snippet extraction.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
import time
import zlib
from pathlib import Path
from typing import Any


SKIP_DIRS = {".git", "node_modules", "__pycache__", ".Trash"}
SNIPPET_START = "[[MATCH]]"
SNIPPET_END = "[[/MATCH]]"


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS documents (
            path TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            folder_tag TEXT NOT NULL,
            mtime_ms INTEGER NOT NULL,
            size INTEGER NOT NULL,
            page_count INTEGER NOT NULL,
            indexed_at INTEGER NOT NULL
        );
        """
    )
    conn.execute(
        """
        CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
            doc_path,
            doc_name,
            folder_tag,
            page_number UNINDEXED,
            content,
            tokenize = 'porter unicode61'
        );
        """
    )
    conn.commit()


def compute_folder_tag(root_dir: Path, file_path: Path) -> str:
    try:
        rel = file_path.relative_to(root_dir)
    except ValueError:
        return "General"
    parts = rel.parts
    if len(parts) <= 1:
        return "Root"
    return parts[0]


def scan_pdf_files(root_dir: Path) -> list[dict[str, Any]]:
    if not root_dir.exists() or not root_dir.is_dir():
        return []
    found: list[dict[str, Any]] = []
    for current_root, dir_names, file_names in os.walk(root_dir):
        dir_names[:] = sorted(
            d for d in dir_names if not d.startswith(".") and d not in SKIP_DIRS
        )
        for fname in sorted(file_names):
            if fname.startswith(".") or not fname.lower().endswith(".pdf"):
                continue
            full_path = Path(current_root) / fname
            try:
                st = full_path.stat()
            except OSError:
                continue
            found.append(
                {
                    "path": str(full_path),
                    "name": fname,
                    "folderTag": compute_folder_tag(root_dir, full_path),
                    "mtimeMs": int(st.st_mtime * 1000),
                    "size": int(st.st_size),
                }
            )
    return found


def compute_diff(conn: sqlite3.Connection, root_dir: Path) -> dict[str, Any]:
    disk_files = scan_pdf_files(root_dir)
    disk_by_path = {item["path"]: item for item in disk_files}

    existing_rows = conn.execute(
        "SELECT path, mtime_ms, size FROM documents"
    ).fetchall()
    existing_map = {row[0]: (int(row[1]), int(row[2])) for row in existing_rows}

    changed: list[dict[str, Any]] = []
    unchanged_count = 0
    for item in disk_files:
        prev = existing_map.get(item["path"])
        if prev is not None and prev[0] == item["mtimeMs"] and prev[1] == item["size"]:
            unchanged_count += 1
        else:
            changed.append(item)

    removed = [path for path in existing_map.keys() if path not in disk_by_path]
    return {
        "rootDir": str(root_dir),
        "changed": changed,
        "removed": removed,
        "unchangedCount": unchanged_count,
        "totalOnDisk": len(disk_files),
    }


def _decode_pdf_literal(raw: bytes) -> str:
    out = bytearray()
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == 92 and i + 1 < n:  # backslash
            nxt = raw[i + 1]
            if nxt in (110,):  # \n
                out.append(10)
                i += 2
                continue
            if nxt in (114,):  # \r
                out.append(13)
                i += 2
                continue
            if nxt in (116,):  # \t
                out.append(9)
                i += 2
                continue
            if nxt in (98,):  # \b
                out.append(8)
                i += 2
                continue
            if nxt in (102,):  # \f
                out.append(12)
                i += 2
                continue
            if nxt in (40, 41, 92):  # \( \) \\
                out.append(nxt)
                i += 2
                continue
            if 48 <= nxt <= 55:  # octal \ddd
                oct_digits = bytes([nxt])
                j = i + 2
                while j < n and len(oct_digits) < 3 and 48 <= raw[j] <= 55:
                    oct_digits += bytes([raw[j]])
                    j += 1
                out.append(int(oct_digits, 8) & 0xFF)
                i = j
                continue
        out.append(ch)
        i += 1
    if out.startswith(b"\xfe\xff"):
        return out[2:].decode("utf-16-be", errors="ignore")
    return out.decode("latin-1", errors="ignore")


def _extract_text_from_stream_bytes(stream_bytes: bytes) -> str:
    chunks: list[str] = []
    # Match (...) literal strings or <hex> strings inside BT...ET blocks
    for match in re.finditer(rb"\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>", stream_bytes):
        hex_group = match.group(1)
        if hex_group is not None:
            hex_clean = re.sub(rb"\s+", b"", hex_group).decode("ascii", errors="ignore")
            if len(hex_clean) >= 2 and len(hex_clean) % 2 == 0:
                try:
                    raw_bytes = bytes.fromhex(hex_clean)
                    decoded = (
                        raw_bytes[2:].decode("utf-16-be", errors="ignore")
                        if raw_bytes.startswith(b"\xfe\xff")
                        else raw_bytes.decode("latin-1", errors="ignore")
                    ).strip()
                    if decoded:
                        chunks.append(decoded)
                except ValueError:
                    pass
            continue
        token = match.group(0)[1:-1]
        decoded = _decode_pdf_literal(token).strip()
        if decoded:
            chunks.append(decoded)
    return " ".join(chunks)


def extract_pdf_pages_fallback(pdf_path: Path) -> list[dict[str, Any]]:
    """
    Pure-Python fallback extractor when pymupdf/pypdf are not installed.
    Decodes uncompressed or FlateDecode PDF content streams.
    """
    try:
        data = pdf_path.read_bytes()
    except OSError:
        return []

    pages_text: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", data, re.DOTALL):
        raw_stream = match.group(1)
        candidates = [raw_stream]
        try:
            candidates.insert(0, zlib.decompress(raw_stream))
        except zlib.error:
            pass
        for candidate in candidates:
            if b"BT" in candidate and (b"Tj" in candidate or b"TJ" in candidate):
                text = _extract_text_from_stream_bytes(candidate)
                if text.strip():
                    pages_text.append(text.strip())
                break

    if not pages_text:
        return [{"pageNumber": 1, "text": ""}]
    return [
        {"pageNumber": idx + 1, "text": txt}
        for idx, txt in enumerate(pages_text)
    ]


def extract_pdf_pages_standalone(pdf_path: Path) -> list[dict[str, Any]]:
    try:
        import fitz  # type: ignore

        doc = fitz.open(str(pdf_path))
        pages = [
            {"pageNumber": i + 1, "text": page.get_text("text") or ""}
            for i, page in enumerate(doc)
        ]
        doc.close()
        return pages or [{"pageNumber": 1, "text": ""}]
    except ImportError:
        pass

    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(pdf_path))
        pages = [
            {"pageNumber": i + 1, "text": page.extract_text() or ""}
            for i, page in enumerate(reader.pages)
        ]
        return pages or [{"pageNumber": 1, "text": ""}]
    except ImportError:
        pass

    return extract_pdf_pages_fallback(pdf_path)


def read_stats(conn: sqlite3.Connection, db_path: str) -> dict[str, Any]:
    doc_count_row = conn.execute("SELECT COUNT(*) FROM documents").fetchone()
    page_count_row = conn.execute("SELECT COUNT(*) FROM pages_fts").fetchone()
    tags_rows = conn.execute(
        "SELECT DISTINCT folder_tag FROM documents ORDER BY folder_tag ASC"
    ).fetchall()
    meta_rows = conn.execute("SELECT key, value FROM meta").fetchall()
    meta = {row[0]: row[1] for row in meta_rows}
    last_indexed_raw = meta.get("last_indexed_at")
    return {
        "ok": True,
        "indexedDocs": int(doc_count_row[0]) if doc_count_row else 0,
        "totalPages": int(page_count_row[0]) if page_count_row else 0,
        "folderTags": [str(r[0]) for r in tags_rows if r[0]],
        "dbPath": db_path,
        "rootDir": meta.get("root_dir", ""),
        "lastIndexedAt": int(last_indexed_raw) if last_indexed_raw else None,
    }


def upsert_pages_payload(
    conn: sqlite3.Connection, db_path: str, payload: dict[str, Any]
) -> dict[str, Any]:
    now_ms = int(time.time() * 1000)
    root_dir = str(payload.get("rootDir", ""))
    files = payload.get("files", [])
    removed = payload.get("removed", [])

    updated_docs = 0
    removed_docs = 0

    with conn:
        for path in removed:
            conn.execute("DELETE FROM documents WHERE path = ?", (path,))
            conn.execute("DELETE FROM pages_fts WHERE doc_path = ?", (path,))
            removed_docs += 1

        for file_entry in files:
            path = str(file_entry["path"])
            name = str(file_entry["name"])
            folder_tag = str(file_entry.get("folderTag", "Root"))
            mtime_ms = int(file_entry.get("mtimeMs", 0))
            size = int(file_entry.get("size", 0))
            pages = file_entry.get("pages", [])

            conn.execute("DELETE FROM pages_fts WHERE doc_path = ?", (path,))
            conn.execute(
                """
                INSERT INTO documents (path, name, folder_tag, mtime_ms, size, page_count, indexed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    name = excluded.name,
                    folder_tag = excluded.folder_tag,
                    mtime_ms = excluded.mtime_ms,
                    size = excluded.size,
                    page_count = excluded.page_count,
                    indexed_at = excluded.indexed_at
                """,
                (path, name, folder_tag, mtime_ms, size, len(pages), now_ms),
            )
            for page in pages:
                page_num = int(page.get("pageNumber", 1))
                text = str(page.get("text", "")).strip()
                conn.execute(
                    """
                    INSERT INTO pages_fts (doc_path, doc_name, folder_tag, page_number, content)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (path, name, folder_tag, page_num, text),
                )
            updated_docs += 1

        if root_dir:
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('root_dir', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (root_dir,),
            )
        conn.execute(
            "INSERT INTO meta (key, value) VALUES ('last_indexed_at', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (str(now_ms),),
        )

    stats = read_stats(conn, db_path)
    stats["updatedDocs"] = updated_docs
    stats["removedDocs"] = removed_docs
    return stats


def build_fts_query(raw_query: str) -> str:
    """
    Converts a user search string into a safe SQLite FTS5 MATCH expression.
    Preserves quoted phrases and supports prefix matching on trailing terms.
    """
    trimmed = raw_query.strip()
    if not trimmed:
        return ""

    tokens: list[str] = []
    for match in re.finditer(r'"([^"]+)"|([^\s]+)', trimmed):
        phrase = match.group(1)
        word = match.group(2)
        if phrase is not None:
            cleaned = re.sub(r"[^\w\s]+", " ", phrase).strip()
            if cleaned:
                tokens.append(f'"{cleaned}"')
        elif word is not None:
            if word.upper() in {"OR", "AND"} and tokens:
                tokens.append(word.upper())
                continue
            parts = [p for p in re.split(r"[^\w]+", word) if p]
            for part in parts:
                tokens.append(f'"{part}"*')
    if not tokens:
        return ""
    while tokens and tokens[-1] in {"OR", "AND"}:
        tokens.pop()
    return " ".join(tokens)


def run_search(
    conn: sqlite3.Connection,
    query: str,
    folder_tag: str | None,
    limit: int,
) -> dict[str, Any]:
    fts_expr = build_fts_query(query)
    if not fts_expr:
        return {"ok": True, "query": query, "results": []}

    safe_limit = max(1, min(limit, 100))
    sql = """
        SELECT
            doc_path,
            doc_name,
            folder_tag,
            CAST(page_number AS INTEGER) AS page_num,
            snippet(pages_fts, 4, ?, ?, ' ... ', 24) AS match_snippet,
            bm25(pages_fts, 0.5, 2.0, 0.5, 5.0) AS rank_score
        FROM pages_fts
        WHERE pages_fts MATCH ?
    """
    params: list[Any] = [SNIPPET_START, SNIPPET_END, fts_expr]
    if folder_tag and folder_tag != "ALL":
        sql += " AND folder_tag = ?"
        params.append(folder_tag)
    sql += " ORDER BY rank_score ASC LIMIT ?"
    params.append(safe_limit)

    try:
        rows = conn.execute(sql, params).fetchall()
    except sqlite3.OperationalError as exc:
        return {"ok": False, "error": f"FTS5 query error: {exc}"}

    results = [
        {
            "path": str(row[0]),
            "name": str(row[1]),
            "folderTag": str(row[2]),
            "pageNumber": int(row[3]),
            "snippet": str(row[4] or ""),
            "score": float(row[5]) if row[5] is not None else 0.0,
        }
        for row in rows
    ]
    return {"ok": True, "query": query, "results": results}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="FilemanDAL SQLite FTS5 Study Indexer")
    sub = parser.add_subparsers(dest="command", required=True)

    p_diff = sub.add_parser("diff", help="Diff PDFs on disk against SQLite index")
    p_diff.add_argument("--db", required=True)
    p_diff.add_argument("--root", required=True)

    p_upsert = sub.add_parser("upsert-pages", help="Upsert pre-extracted page JSON from stdin")
    p_upsert.add_argument("--db", required=True)

    p_index = sub.add_parser("index", help="Index a books folder directly in Python")
    p_index.add_argument("--db", required=True)
    p_index.add_argument("--root", required=True)

    p_search = sub.add_parser("search", help="Search indexed PDFs via FTS5")
    p_search.add_argument("--db", required=True)
    p_search.add_argument("--query", required=True)
    p_search.add_argument("--folder", default=None)
    p_search.add_argument("--limit", type=int, default=40)

    p_stats = sub.add_parser("stats", help="Get current index stats")
    p_stats.add_argument("--db", required=True)

    args = parser.parse_args(argv)
    db_path = str(Path(args.db).expanduser())
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(db_path)
    try:
        ensure_schema(conn)
        if args.command == "diff":
            diff_res = compute_diff(conn, Path(args.root).expanduser())
            diff_res["ok"] = True
            print(json.dumps(diff_res))
            return 0

        if args.command == "upsert-pages":
            raw = sys.stdin.read()
            payload = json.loads(raw) if raw.strip() else {}
            res = upsert_pages_payload(conn, db_path, payload)
            print(json.dumps(res))
            return 0

        if args.command == "index":
            root_path = Path(args.root).expanduser()
            diff_res = compute_diff(conn, root_path)
            files_with_pages = []
            for item in diff_res["changed"]:
                pages = extract_pdf_pages_standalone(Path(item["path"]))
                files_with_pages.append({**item, "pages": pages})
            res = upsert_pages_payload(
                conn,
                db_path,
                {
                    "rootDir": str(root_path),
                    "files": files_with_pages,
                    "removed": diff_res["removed"],
                },
            )
            res["unchangedDocs"] = diff_res["unchangedCount"]
            print(json.dumps(res))
            return 0

        if args.command == "search":
            res = run_search(conn, args.query, args.folder, args.limit)
            print(json.dumps(res))
            return 0 if res.get("ok") else 1

        if args.command == "stats":
            res = read_stats(conn, db_path)
            print(json.dumps(res))
            return 0
    finally:
        conn.close()

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
