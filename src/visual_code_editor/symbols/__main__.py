"""Command line: write the ``code-symbol-index/1`` of one repository.

    python -m visual_code_editor.symbols --repo DIR --name REPOSITORY
        [--commit REV] [--with-text] [--include GLOB ...] [--exclude GLOB ...]
        [--out FILE]

``--repo`` at the top of a git work tree is read at ``--commit`` (default
``HEAD``) from the object store; any other directory is read from disk under a
content edition, and ``--commit`` is refused. ``--with-text`` embeds each file's
text so a reader can show the exact lines an anchor names. The document is
written as canonical JSON (sorted keys, no spaces, UTF-8) and a newline, to
``--out`` or standard output. Exit status 2 means the input was refused.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from visual_code_editor.symbols.python_index import build_index, canonical_json
from visual_code_editor.symbols.sources import SourceError, read_source


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m visual_code_editor.symbols", description=__doc__.splitlines()[0])
    parser.add_argument("--repo", required=True, type=Path, help="repository directory")
    parser.add_argument("--name", required=True, help="repository name written into the index")
    parser.add_argument("--commit", default=None, help="commit to read (git work trees only; default HEAD)")
    parser.add_argument("--with-text", action="store_true", help="embed each file's text")
    parser.add_argument("--include", action="extend", nargs="+", default=[], metavar="GLOB", help="keep only paths matching a glob")
    parser.add_argument("--exclude", action="extend", nargs="+", default=[], metavar="GLOB", help="drop paths matching a glob")
    parser.add_argument("--out", type=Path, default=None, help="output file (default: standard output)")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        source = read_source(args.repo, args.commit, args.include, args.exclude)
        document = build_index(args.name, source.commit, source.files, with_text=args.with_text)
    except (SourceError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    payload = (canonical_json(document) + "\n").encode("utf-8")
    if args.out is None:
        sys.stdout.buffer.write(payload)
        sys.stdout.buffer.flush()
    else:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_bytes(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
