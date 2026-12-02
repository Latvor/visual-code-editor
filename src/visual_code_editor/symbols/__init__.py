"""Symbol indexes: the exact AST symbols, imports and steps of a repository at one edition.

``build_index`` turns ``(path, bytes)`` pairs into a ``code-symbol-index/1``
document; ``read_source`` reads a repository's files at a git commit or from a
plain directory; ``fingerprint`` hashes a span the way every index does. The
command line is ``python -m visual_code_editor.symbols``.
"""

from visual_code_editor.symbols.fingerprint import fingerprint, normalise_span, normalise_text, span_text
from visual_code_editor.symbols.python_index import (
    EXTRACTOR,
    FORMAT,
    build_index,
    canonical_json,
    content_edition,
    digest_of,
    index_file,
    is_test_file,
    module_name,
)
from visual_code_editor.symbols.sources import SourceError, SourceTree, read_source

__all__ = [
    "EXTRACTOR",
    "FORMAT",
    "SourceError",
    "SourceTree",
    "build_index",
    "canonical_json",
    "content_edition",
    "digest_of",
    "fingerprint",
    "index_file",
    "is_test_file",
    "module_name",
    "normalise_span",
    "normalise_text",
    "read_source",
    "span_text",
]
