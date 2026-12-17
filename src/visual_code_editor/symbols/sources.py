"""Read the Python files of a repository at one edition.

Two kinds of source:

* the top of a git work tree: the files of one commit (``HEAD`` unless named),
  listed by ``git ls-tree`` and read through a single ``git cat-file --batch``
  process. The working tree is never read, so an index always describes
  exactly the commit it names. Symbolic links and submodules are skipped.
* any other directory (including one nested inside another repository's work
  tree): the files on disk, walked in sorted order, skipping folders whose
  name starts with ``.`` and ``__pycache__``. Its edition is a content edition
  derived from the files read (see ``python_index.content_edition``).

Every git process is started without a console window on Windows
(``CREATE_NO_WINDOW``), so a background caller never opens one.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from dataclasses import dataclass
from fnmatch import fnmatchcase
from pathlib import Path

from visual_code_editor.symbols.python_index import content_edition

CREATE_NO_WINDOW = 0x08000000
_CREATION_FLAGS = CREATE_NO_WINDOW if sys.platform == "win32" else 0
_COMMIT = re.compile(r"^(?:[0-9a-f]{40}|[0-9a-f]{64})$")


class SourceError(RuntimeError):
    """The source could not be read as asked."""


@dataclass(frozen=True)
class SourceTree:
    """The files read at one edition."""

    commit: str
    files: list[tuple[str, bytes]]
    from_git: bool


def _git(repo: Path, *args: str, stdin: bytes | None = None) -> bytes:
    completed = subprocess.run(
        ["git", "-C", str(repo), *args],
        input=stdin,
        capture_output=True,
        check=False,
        creationflags=_CREATION_FLAGS,
    )
    if completed.returncode != 0:
        message = completed.stderr.decode("utf-8", "replace").strip()
        raise SourceError(f"git {args[0]} failed: {message}")
    return completed.stdout


def selected(path: str, include: list[str], exclude: list[str]) -> bool:
    """A ``.py`` path the globs keep (case-sensitive ``fnmatch`` on the repository-relative path)."""
    if not path.endswith(".py"):
        return False
    if include and not any(fnmatchcase(path, pattern) for pattern in include):
        return False
    return not any(fnmatchcase(path, pattern) for pattern in exclude)


def git_top(repo: Path) -> bool:
    """True when ``repo`` is the top of a git work tree."""
    try:
        completed = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--show-toplevel"],
            capture_output=True,
            check=False,
            creationflags=_CREATION_FLAGS,
        )
    except OSError:
        return False
    if completed.returncode != 0:
        return False
    top = completed.stdout.decode("utf-8", "replace").strip()
    return bool(top) and Path(top).resolve() == repo.resolve()


def read_git(repo: Path, revision: str, include: list[str], exclude: list[str]) -> SourceTree:
    """The selected files of ``revision``, read from the object store."""
    commit = _git(repo, "rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}").decode().strip()
    if not _COMMIT.match(commit):
        raise SourceError(f"{revision!r} did not resolve to a commit")
    listing = _git(repo, "ls-tree", "-r", "-z", commit)
    paths: list[str] = []
    for record in listing.split(b"\0"):
        if not record:
            continue
        meta, _, raw_path = record.partition(b"\t")
        mode, kind, _object = meta.split(b" ")
        if kind != b"blob" or mode == b"120000":
            continue
        try:
            path = raw_path.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if "\n" in path or not selected(path, include, exclude):
            continue
        paths.append(path)
    paths.sort()
    if not paths:
        return SourceTree(commit, [], True)
    request = "".join(f"{commit}:{path}\n" for path in paths).encode("utf-8")
    output = _git(repo, "cat-file", "--batch", stdin=request)
    files: list[tuple[str, bytes]] = []
    position = 0
    for path in paths:
        newline = output.index(b"\n", position)
        header = output[position:newline].decode("utf-8", "replace").split(" ")
        position = newline + 1
        if len(header) != 3 or header[1] != "blob":
            raise SourceError(f"git cat-file could not read {path}")
        size = int(header[2])
        files.append((path, output[position : position + size]))
        position += size + 1
    return SourceTree(commit, files, True)


def read_directory(repo: Path, include: list[str], exclude: list[str]) -> SourceTree:
    """The selected files on disk under ``repo``, with their content edition."""
    files: list[tuple[str, bytes]] = []
    for folder, dirs, names in os.walk(repo):
        dirs[:] = sorted(name for name in dirs if not name.startswith(".") and name != "__pycache__")
        for name in sorted(names):
            full = Path(folder) / name
            path = full.relative_to(repo).as_posix()
            if selected(path, include, exclude):
                files.append((path, full.read_bytes()))
    files.sort(key=lambda item: item[0])
    return SourceTree(content_edition(files), files, False)


def read_source(repo: Path, revision: str | None, include: list[str], exclude: list[str]) -> SourceTree:
    """Read ``repo`` at ``revision``: git when it is the top of a work tree, else the directory."""
    if not repo.is_dir():
        raise SourceError(f"{repo} is not a directory")
    if git_top(repo):
        return read_git(repo, revision or "HEAD", include, exclude)
    if revision is not None:
        raise SourceError("--commit needs the top of a git work tree")
    return read_directory(repo, include, exclude)
