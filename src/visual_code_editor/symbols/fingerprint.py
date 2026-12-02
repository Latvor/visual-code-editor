"""Span text and content fingerprints for indexed source.

A span is ``lines`` ``[start, end]`` (1-based, inclusive) and ``columns``
``[start, end]`` (1-based Unicode code points; the start column applies to the
start line, the end column to the end line and is exclusive). ``span_text``
cuts that span out of a file's text (line endings already normalised to
``"\\n"``).

``fingerprint`` hashes the span after a small normalisation, so the same code
reads the same wherever it sits:

1. split the span text on ``"\\n"``;
2. strip trailing spaces and tabs (only those) from every line;
3. over the non-empty lines after the first, find the smallest count of leading
   spaces and tabs, and remove exactly that many leading characters from each
   non-empty line after the first (empty lines stay empty). The first line
   starts at the span's own column, so it carries no indentation of its own;
4. join with ``"\\n"`` and take the SHA-256 of the UTF-8 bytes, as lower-case
   hex.

A method moved to module level, or a block re-indented under a new ``if``,
keeps its fingerprint; any change to its words does not.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence

_INDENT = (" ", "\t")


def normalise_text(text: str) -> str:
    """Normalise ``\\r\\n`` and lone ``\\r`` line endings to ``\\n``."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def span_text(text: str, lines: Sequence[int], columns: Sequence[int]) -> str:
    """The exact text of a span: code-point columns, end column exclusive."""
    start_line, end_line = int(lines[0]), int(lines[1])
    start_col, end_col = int(columns[0]), int(columns[1])
    rows = text.split("\n")
    if start_line == end_line:
        return rows[start_line - 1][start_col - 1 : end_col - 1]
    first = rows[start_line - 1][start_col - 1 :]
    middle = rows[start_line : end_line - 1]
    last = rows[end_line - 1][: end_col - 1]
    return "\n".join([first, *middle, last])


def _leading_indent(line: str) -> int:
    count = 0
    for char in line:
        if char not in _INDENT:
            break
        count += 1
    return count


def normalise_span(span: str) -> str:
    """Strip trailing spaces/tabs per line and remove the common indent after the first line."""
    rows = [row.rstrip(" \t") for row in span.split("\n")]
    rest = [row for row in rows[1:] if row]
    if rest:
        indent = min(_leading_indent(row) for row in rest)
        rows = [rows[0], *(row[indent:] if row else row for row in rows[1:])]
    return "\n".join(rows)


def fingerprint_of(span: str) -> str:
    """SHA-256 hex of a span's normalised text."""
    return hashlib.sha256(normalise_span(span).encode("utf-8")).hexdigest()


def fingerprint(text: str, lines: Sequence[int], columns: Sequence[int]) -> str:
    """The fingerprint of the span ``lines``/``columns`` in ``text``."""
    return fingerprint_of(span_text(text, lines, columns))
