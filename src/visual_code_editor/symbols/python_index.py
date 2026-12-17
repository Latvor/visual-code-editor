"""Index Python source into a ``code-symbol-index/1`` document with the stdlib ``ast``.

One index describes one repository at one edition (a git commit, or a content
edition for a plain directory). Each Python file lists *entries*, every one with
an exact span (``lines`` 1-based inclusive, ``columns`` 1-based code points with
an exclusive end) and a content ``fingerprint`` (see ``fingerprint.py``):

``module``
    the whole file; locator ``""``.
``class`` / ``function`` / ``method``
    every ``class`` and ``def`` (``async def`` included); the locator is its
    qualified name inside the file (``Stock.add``, ``outer.inner``). A name
    defined again in the same scope gets ``~2``, ``~3`` in source order. They
    carry ``test``, ``bodyFingerprint`` (the body alone, so a rename keeps it),
    ``calls`` (each call written as a dotted name, with its span, outside any
    nested ``def``, ``class`` or ``lambda``) and, for functions, ``params``.
``import``
    every ``import`` / ``from ... import`` statement; locator
    ``import:<absolute module>`` (``~2`` for a repeat). ``bindings`` name what
    each local name is bound to, as a dotted target, so a caller's dotted name
    can be resolved to a module and a symbol.
``statement``
    the steps of a function: ``<function>/entry`` for its signature, then
    ``<function>/step:1`` ... for its body (a docstring is skipped) and
    ``step:3.1`` ... for the statements inside compound statement 3. Each
    carries ``step``: its ordinal, kind, the ``block`` of its parent it sits in
    (``entry``; ``body``; ``orelse``; ``handler:<k>``; ``finally``;
    ``case:<k>``), and the names it defines, uses and calls.
    A compound statement's names come from its header only; its children carry
    their own. ``uses`` holds data reads: a call's callee is listed under
    ``calls``, and only the receiver of an attribute call (``stock`` in
    ``stock.add(...)``) counts as a use. Names bound by a comprehension stay
    inside it. An augmented assignment and a subscript store both define and use
    their target.

Everything is deterministic: files sort by path, entries by locator, and the
document's ``digest`` is the SHA-256 of its canonical JSON (sorted keys, no
spaces, non-ASCII kept) without the digest itself.
"""

from __future__ import annotations

import ast
import hashlib
import json
import re
from collections.abc import Iterable
from typing import Any

from visual_code_editor.symbols.fingerprint import fingerprint, normalise_text

FORMAT = "code-symbol-index/1"
EXTRACTOR = "python-ast/1"
LANGUAGE = "python"
REPOSITORY_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
_EXCLUDED_ROOTS = frozenset({"", "tests", "test", "conftest", "setup"})

Json = dict[str, Any]


def canonical_json(value: Any) -> str:
    """Compact, key-sorted JSON with non-ASCII kept: the bytes the digest is taken over."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def digest_of(document: Json) -> str:
    """SHA-256 hex of a document's canonical JSON without its ``digest`` key."""
    body = {key: value for key, value in document.items() if key != "digest"}
    return hashlib.sha256(canonical_json(body).encode("utf-8")).hexdigest()


def module_name(path: str) -> str:
    """The dotted module a repository-relative ``.py`` path defines."""
    stem = path[:-3] if path.endswith(".py") else path
    dotted = stem.replace("/", ".")
    if dotted.startswith("src.") and len(dotted) > len("src."):
        dotted = dotted[len("src.") :]
    if dotted == "__init__":
        return ""
    if dotted.endswith(".__init__"):
        dotted = dotted[: -len(".__init__")]
    return dotted


def is_test_file(path: str) -> bool:
    """A test file: ``test_*.py``, ``*_test.py`` or anything under a ``tests`` folder."""
    parts = path.split("/")
    base = parts[-1]
    return base.startswith("test_") or base.endswith("_test.py") or "tests" in parts[:-1]


def content_edition(files: Iterable[tuple[str, bytes]]) -> str:
    """The edition of a plain directory: 40 hex of the SHA-256 over its sorted ``[path, sha256]`` list."""
    listing = sorted([path, hashlib.sha256(raw).hexdigest()] for path, raw in files)
    return hashlib.sha256(canonical_json(listing).encode("utf-8")).hexdigest()[:40]


def provided_roots(paths: Iterable[str]) -> list[str]:
    """Top-level module roots of every non-test file."""
    roots = {module_name(path).split(".")[0] for path in paths if not is_test_file(path)}
    return sorted(root for root in roots if root not in _EXCLUDED_ROOTS)


def dotted(node: ast.AST | None) -> str | None:
    """``a.b.c`` for a Name or an Attribute chain rooted at a Name; None otherwise."""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        base = dotted(node.value)
        return f"{base}.{node.attr}" if base else None
    return None


def _is_docstring(statement: ast.stmt) -> bool:
    return (
        isinstance(statement, ast.Expr)
        and isinstance(statement.value, ast.Constant)
        and isinstance(statement.value.value, str)
    )


_SCOPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
_COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)

_STEP_KINDS: dict[type, str] = {
    ast.Assign: "assign",
    ast.AugAssign: "assign",
    ast.AnnAssign: "assign",
    ast.Return: "return",
    ast.If: "branch",
    ast.For: "loop",
    ast.AsyncFor: "loop",
    ast.While: "loop",
    ast.With: "with",
    ast.AsyncWith: "with",
    ast.Try: "try",
    ast.Match: "match",
    ast.Raise: "raise",
    ast.Assert: "assert",
    ast.Delete: "delete",
    ast.Pass: "pass",
    ast.Break: "break",
    ast.Continue: "continue",
    ast.Global: "global",
    ast.Nonlocal: "nonlocal",
    ast.Import: "import",
    ast.ImportFrom: "import",
    ast.FunctionDef: "def",
    ast.AsyncFunctionDef: "def",
    ast.ClassDef: "def",
}
if hasattr(ast, "TryStar"):
    _STEP_KINDS[ast.TryStar] = "try"
if hasattr(ast, "TypeAlias"):
    _STEP_KINDS[ast.TypeAlias] = "assign"


def step_kind(statement: ast.stmt) -> str:
    """The walkthrough word for one statement."""
    if isinstance(statement, ast.Expr):
        value = statement.value.value if isinstance(statement.value, ast.Await) else statement.value
        return "call" if isinstance(value, ast.Call) else "expression"
    return _STEP_KINDS.get(type(statement), "expression")


def child_blocks(statement: ast.stmt) -> list[tuple[ast.stmt, str]]:
    """The statements nested in a compound statement, in reading order, each with the block it sits in.

    Blocks: ``body`` (the main body), ``orelse`` (an ``else``), ``handler:<k>``
    (the k-th ``except``, 1-based), ``finally`` and ``case:<k>`` (the k-th
    ``case``, 1-based).
    """

    def tagged(statements: list[ast.stmt], block: str) -> list[tuple[ast.stmt, str]]:
        return [(child, block) for child in statements]

    if isinstance(statement, (ast.If, ast.For, ast.AsyncFor, ast.While)):
        return [*tagged(statement.body, "body"), *tagged(statement.orelse, "orelse")]
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        return tagged(statement.body, "body")
    if isinstance(statement, ast.Try) or (hasattr(ast, "TryStar") and isinstance(statement, ast.TryStar)):
        handlers = [pair for k, handler in enumerate(statement.handlers, start=1) for pair in tagged(handler.body, f"handler:{k}")]
        return [
            *tagged(statement.body, "body"),
            *handlers,
            *tagged(statement.orelse, "orelse"),
            *tagged(statement.finalbody, "finally"),
        ]
    if isinstance(statement, ast.Match):
        return [pair for k, case in enumerate(statement.cases, start=1) for pair in tagged(case.body, f"case:{k}")]
    return []


class _Names:
    """The names one statement (or statement header) stores, reads and calls."""

    def __init__(self) -> None:
        self.defines: set[str] = set()
        self.uses: set[str] = set()
        self.calls: set[str] = set()

    def result(self) -> tuple[list[str], list[str], list[str]]:
        return sorted(self.defines), sorted(self.uses), sorted(self.calls)

    def use(self, name: str, shadow: frozenset[str]) -> None:
        if name.split(".")[0] not in shadow:
            self.uses.add(name)

    def store_target(self, node: ast.AST, shadow: frozenset[str] = frozenset()) -> None:
        """A stored target: a name or chain is defined; a subscript defines and uses its base."""
        if isinstance(node, ast.Subscript):
            base = dotted(node.value)
            if base:
                self.defines.add(base)
                self.use(base, shadow)
            else:
                self.visit(node.value, shadow)
            self.visit(node.slice, shadow)
            return
        self.visit(node, shadow)

    def visit(self, node: ast.AST | None, shadow: frozenset[str] = frozenset()) -> None:
        if node is None or isinstance(node, _SCOPES):
            return
        if isinstance(node, ast.Name):
            if isinstance(node.ctx, ast.Store):
                self.defines.add(node.id)
            elif isinstance(node.ctx, ast.Load):
                self.use(node.id, shadow)
            return
        if isinstance(node, ast.Attribute):
            chain = dotted(node)
            if chain is None:
                self.visit(node.value, shadow)
            elif isinstance(node.ctx, ast.Store):
                self.defines.add(chain)
            elif isinstance(node.ctx, ast.Load):
                self.use(chain, shadow)
            return
        if isinstance(node, ast.Subscript) and isinstance(node.ctx, (ast.Store, ast.Del)):
            self.store_target(node, shadow)
            return
        if isinstance(node, ast.Call):
            name = dotted(node.func)
            if name:
                self.calls.add(name)
                if "." in name:
                    self.use(name.rsplit(".", 1)[0], shadow)
            else:
                self.visit(node.func, shadow)
            for argument in node.args:
                self.visit(argument, shadow)
            for keyword in node.keywords:
                self.visit(keyword.value, shadow)
            return
        if isinstance(node, _COMPREHENSIONS):
            inner = set(shadow)
            for generator in node.generators:
                inner.update(_target_names(generator.target))
            inner_shadow = frozenset(inner)
            for index, generator in enumerate(node.generators):
                self.visit(generator.iter, shadow if index == 0 else inner_shadow)
                for condition in generator.ifs:
                    self.visit(condition, inner_shadow)
            if isinstance(node, ast.DictComp):
                self.visit(node.key, inner_shadow)
                self.visit(node.value, inner_shadow)
            else:
                self.visit(node.elt, inner_shadow)
            return
        if isinstance(node, ast.NamedExpr):
            self.defines.add(node.target.id)
            self.visit(node.value, shadow)
            return
        for child in ast.iter_child_nodes(node):
            self.visit(child, shadow)


def _target_names(node: ast.AST) -> set[str]:
    return {child.id for child in ast.walk(node) if isinstance(child, ast.Name)}


def _import_locals(statement: ast.Import | ast.ImportFrom) -> list[str]:
    if isinstance(statement, ast.Import):
        return [alias.asname or alias.name.split(".")[0] for alias in statement.names]
    return [alias.asname or alias.name for alias in statement.names if alias.name != "*"]


def describe_step(statement: ast.stmt) -> tuple[list[str], list[str], list[str]]:
    """``(defines, uses, calls)`` for one step: a compound statement's header, a simple one whole."""
    names = _Names()
    if isinstance(statement, ast.If):
        names.visit(statement.test)
    elif isinstance(statement, (ast.For, ast.AsyncFor)):
        names.store_target(statement.target)
        names.visit(statement.iter)
    elif isinstance(statement, ast.While):
        names.visit(statement.test)
    elif isinstance(statement, (ast.With, ast.AsyncWith)):
        for item in statement.items:
            names.visit(item.context_expr)
            if item.optional_vars is not None:
                names.store_target(item.optional_vars)
    elif isinstance(statement, ast.Match):
        names.visit(statement.subject)
    elif isinstance(statement, ast.Try) or (hasattr(ast, "TryStar") and isinstance(statement, ast.TryStar)):
        pass
    elif isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        names.defines.add(statement.name)
        for decorator in statement.decorator_list:
            names.visit(decorator)
        if isinstance(statement, ast.ClassDef):
            for base in statement.bases:
                names.visit(base)
            for keyword in statement.keywords:
                names.visit(keyword.value)
        else:
            for default in [*statement.args.defaults, *statement.args.kw_defaults]:
                names.visit(default)
    elif isinstance(statement, (ast.Import, ast.ImportFrom)):
        names.defines.update(_import_locals(statement))
    elif isinstance(statement, ast.Assign):
        for target in statement.targets:
            names.store_target(target)
        names.visit(statement.value)
    elif isinstance(statement, ast.AugAssign):
        names.store_target(statement.target)
        target = dotted(statement.target)
        if target:
            names.uses.add(target)
        names.visit(statement.value)
    elif isinstance(statement, ast.AnnAssign):
        names.store_target(statement.target)
        names.visit(statement.value)
    elif isinstance(statement, (ast.Global, ast.Nonlocal)):
        pass
    else:
        names.visit(statement)
    return names.result()


def _params(arguments: ast.arguments) -> list[str]:
    ordered = [*arguments.posonlyargs, *arguments.args]
    if arguments.vararg is not None:
        ordered.append(arguments.vararg)
    ordered.extend(arguments.kwonlyargs)
    if arguments.kwarg is not None:
        ordered.append(arguments.kwarg)
    return [argument.arg for argument in ordered]


class _FileIndexer:
    """Walks one parsed file and collects its entries."""

    def __init__(self, path: str, text: str) -> None:
        self.path = path
        self.text = text
        self.rows = text.split("\n")
        self.encoded: dict[int, bytes] = {}
        self.module = module_name(path)
        is_package = path.split("/")[-1] == "__init__.py"
        self.package = self.module if is_package else self.module.rpartition(".")[0]
        self.test_file = is_test_file(path)
        self.entries: list[Json] = []
        self.symbol_counts: dict[tuple[str, str], int] = {}
        self.import_counts: dict[str, int] = {}

    # ---------------------------------------------------------------- spans

    def column(self, lineno: int, byte_offset: int) -> int:
        """1-based code-point column of a UTF-8 byte offset on a line."""
        raw = self.encoded.get(lineno)
        if raw is None:
            raw = self.rows[lineno - 1].encode("utf-8")
            self.encoded[lineno] = raw
        return len(raw[:byte_offset].decode("utf-8", "ignore")) + 1

    def span(self, node: ast.AST) -> tuple[list[int], list[int]]:
        lines = [node.lineno, node.end_lineno]
        columns = [self.column(node.lineno, node.col_offset), self.column(node.end_lineno, node.end_col_offset)]
        return lines, columns

    def entry(self, locator: str, kind: str, lines: list[int], columns: list[int], parent: str | None, **extra: Any) -> Json:
        record: Json = {
            "locator": locator,
            "kind": kind,
            "lines": lines,
            "columns": columns,
            "fingerprint": fingerprint(self.text, lines, columns),
            "parent": parent,
        }
        record.update(extra)
        self.entries.append(record)
        return record

    # ---------------------------------------------------------------- walk

    def run(self, tree: ast.Module) -> list[Json]:
        last = len(self.rows)
        if last > 1 and self.rows[-1] == "":
            last -= 1
        self.entry("", "module", [1, last], [1, len(self.rows[last - 1]) + 1], None)
        self.visit(tree, "", "module", "")
        return sorted(self.entries, key=lambda record: record["locator"])

    def visit(self, node: ast.AST, scope: str, scope_kind: str, prefix: str) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                key = (prefix, child.name)
                count = self.symbol_counts.get(key, 0) + 1
                self.symbol_counts[key] = count
                locator = f"{prefix}{child.name}" + ("" if count == 1 else f"~{count}")
                self.add_symbol(child, locator, scope, scope_kind)
                inner_kind = "class" if isinstance(child, ast.ClassDef) else "function"
                self.visit(child, locator, inner_kind, f"{locator}.")
            elif isinstance(child, (ast.Import, ast.ImportFrom)):
                self.add_import(child, scope)
            else:
                self.visit(child, scope, scope_kind, prefix)

    # ---------------------------------------------------------------- symbols

    def add_symbol(self, node: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef, locator: str, parent: str, scope_kind: str) -> None:
        is_class = isinstance(node, ast.ClassDef)
        kind = "class" if is_class else ("method" if scope_kind == "class" else "function")
        lines, columns = self.span(node)
        body = list(node.body)
        first = body[1] if len(body) > 1 and _is_docstring(body[0]) else body[0]
        body_lines = [first.lineno, node.end_lineno]
        body_columns = [self.column(first.lineno, first.col_offset), columns[1]]
        prefix_word = "Test" if is_class else "test"
        extra: Json = {
            "test": self.test_file and node.name.startswith(prefix_word),
            "bodyFingerprint": fingerprint(self.text, body_lines, body_columns),
            "calls": self.symbol_calls(node),
        }
        if not is_class:
            extra["params"] = _params(node.args)
        self.entry(locator, kind, lines, columns, parent, **extra)
        if not is_class:
            self.add_steps(node, locator)

    def symbol_calls(self, node: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) -> list[Json]:
        if isinstance(node, ast.ClassDef):
            roots: list[ast.AST] = [*node.bases, *node.keywords, *node.body]
        else:
            roots = [node.args, *([node.returns] if node.returns is not None else []), *node.body]
        found: list[Json] = []
        stack = list(reversed(roots))
        while stack:
            current = stack.pop()
            if isinstance(current, _SCOPES):
                continue
            if isinstance(current, ast.Call):
                name = dotted(current.func)
                if name:
                    lines, columns = self.span(current)
                    found.append({"name": name, "lines": lines, "columns": columns})
            stack.extend(reversed(list(ast.iter_child_nodes(current))))
        return sorted(found, key=lambda call: (call["lines"][0], call["columns"][0], call["name"]))

    # ---------------------------------------------------------------- steps

    def add_steps(self, node: ast.FunctionDef | ast.AsyncFunctionDef, locator: str) -> None:
        body = list(node.body)
        first = body[0]
        start = self.column(node.lineno, node.col_offset)
        if first.lineno > node.lineno:
            last = first.lineno - 1
            end = len(self.rows[last - 1].rstrip(" \t")) + 1
        else:
            last = node.lineno
            end = self.column(first.lineno, first.col_offset)
        step = {
            "ordinal": "entry",
            "kind": "entry",
            "block": "entry",
            "defines": sorted(set(_params(node.args))),
            "uses": [],
            "calls": [],
        }
        self.entry(f"{locator}/entry", "statement", [node.lineno, last], [start, end], locator, step=step)
        statements = body[1:] if _is_docstring(body[0]) else body
        self.add_step_list([(statement, "body") for statement in statements], locator, locator, "")

    def add_step_list(self, statements: list[tuple[ast.stmt, str]], parent: str, function: str, prefix: str) -> None:
        for index, (statement, block) in enumerate(statements, start=1):
            ordinal = f"{prefix}{index}"
            locator = f"{function}/step:{ordinal}"
            defines, uses, calls = describe_step(statement)
            lines, columns = self.span(statement)
            step = {
                "ordinal": ordinal,
                "kind": step_kind(statement),
                "block": block,
                "defines": defines,
                "uses": uses,
                "calls": calls,
            }
            self.entry(locator, "statement", lines, columns, parent, step=step)
            children = child_blocks(statement)
            if children:
                self.add_step_list(children, locator, function, f"{ordinal}.")

    # ---------------------------------------------------------------- imports

    def absolute_module(self, node: ast.ImportFrom) -> str:
        if node.level == 0:
            return node.module or ""
        parts = self.package.split(".") if self.package else []
        up = node.level - 1
        base = parts[: len(parts) - up] if up <= len(parts) else []
        return ".".join([*base, *([node.module] if node.module else [])])

    def add_import(self, node: ast.Import | ast.ImportFrom, scope: str) -> None:
        lines, columns = self.span(node)
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.asname:
                    bindings = [{"local": alias.asname, "target": alias.name}]
                else:
                    root = alias.name.split(".")[0]
                    bindings = [{"local": root, "target": root}]
                self.import_entry(alias.name, bindings, False, lines, columns, scope)
            return
        module = self.absolute_module(node)
        star = any(alias.name == "*" for alias in node.names)
        bindings = [
            {"local": alias.asname or alias.name, "target": f"{module}.{alias.name}" if module else alias.name}
            for alias in node.names
            if alias.name != "*"
        ]
        self.import_entry(module, bindings, star, lines, columns, scope)

    def import_entry(self, module: str, bindings: list[Json], star: bool, lines: list[int], columns: list[int], scope: str) -> None:
        base = f"import:{module}"
        count = self.import_counts.get(base, 0) + 1
        self.import_counts[base] = count
        locator = base if count == 1 else f"{base}~{count}"
        self.entry(locator, "import", lines, columns, scope, module=module, bindings=bindings, star=star)


def index_file(path: str, raw: bytes, *, with_text: bool) -> Json:
    """The index record of one Python file read as ``raw`` bytes."""
    record: Json = {
        "path": path,
        "language": LANGUAGE,
        "module": module_name(path),
        "sha256": hashlib.sha256(raw).hexdigest(),
    }
    try:
        text = normalise_text(raw.decode("utf-8-sig"))
    except UnicodeDecodeError:
        record.update({"text": None, "entries": [], "error": "encoding"})
        return record
    record["text"] = text if with_text else None
    try:
        tree = ast.parse(text, filename=path)
    except (SyntaxError, ValueError):
        record.update({"entries": [], "error": "syntax"})
        return record
    record["entries"] = _FileIndexer(path, text).run(tree)
    return record


def build_index(repository: str, commit: str, files: Iterable[tuple[str, bytes]], *, with_text: bool = False) -> Json:
    """A ``code-symbol-index/1`` document over ``(path, bytes)`` pairs, sealed with its digest."""
    if not REPOSITORY_PATTERN.match(repository):
        raise ValueError(f"repository name {repository!r} does not match {REPOSITORY_PATTERN.pattern}")
    listed = sorted(files, key=lambda item: item[0])
    document: Json = {
        "format": FORMAT,
        "repository": repository,
        "commit": commit,
        "extractor": EXTRACTOR,
        "provides": provided_roots(path for path, _ in listed),
        "files": [index_file(path, raw, with_text=with_text) for path, raw in listed],
    }
    document["digest"] = digest_of(document)
    return document
