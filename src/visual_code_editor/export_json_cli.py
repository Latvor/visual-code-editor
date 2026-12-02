#!/usr/bin/env python3
"""CLI: load workspace.json → export diagram JSON to stdout."""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import fields as dc_fields
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from visual_code_editor.model.workspace import WorkspaceModel


def _reconstruct(cls, data):
    """Reconstruct a dataclass from a dict, ignoring extra keys."""
    if data is None:
        return cls.__new__(cls)
    valid = {f.name for f in dc_fields(cls)}
    return cls(**{k: v for k, v in data.items() if k in valid})


def load_workspace(path: str) -> WorkspaceModel:
    from visual_code_editor.model.behavioral import Artifact, CodeBlock, Lifecycle, Stage, Step
    from visual_code_editor.model.crossrefs import CrossReference
    from visual_code_editor.model.organizational import Component, OrganizationalEdge
    from visual_code_editor.model.workspace import WorkspaceModel

    if path == "-":
        raw = json.load(sys.stdin)
    else:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)

    components = {k: _reconstruct(Component, v) for k, v in raw.get("components", {}).items()}
    stores = {k: _reconstruct(Component, v) for k, v in raw.get("stores", {}).items()}
    org_edges = [_reconstruct(OrganizationalEdge, e) for e in raw.get("organizational_edges", [])]
    artifacts = {k: _reconstruct(Artifact, v) for k, v in raw.get("artifacts", {}).items()}
    lifecycles = {k: _reconstruct(Lifecycle, v) for k, v in raw.get("lifecycles", {}).items()}
    stages = {k: _reconstruct(Stage, v) for k, v in raw.get("stages", {}).items()}
    steps = {k: _reconstruct(Step, v) for k, v in raw.get("steps", {}).items()}
    code_blocks = {k: _reconstruct(CodeBlock, v) for k, v in raw.get("code_blocks", {}).items()}
    crossrefs = [_reconstruct(CrossReference, x) for x in raw.get("crossrefs", [])]

    return WorkspaceModel(
        build_id=raw.get("build_id", ""),
        source_root=raw.get("source_root", ""),
        components=components,
        organizational_edges=org_edges,
        artifacts=artifacts,
        lifecycles=lifecycles,
        stages=stages,
        steps=steps,
        code_blocks=code_blocks,
        stores=stores,
        crossrefs=crossrefs,
        source_hash=raw.get("source_hash", ""),
        metadata=raw.get("metadata", {}),
    )


def _ws_to_dict(obj):
    """Convert a dataclass to dict."""
    from dataclasses import asdict
    try:
        return asdict(obj)
    except Exception:
        return obj if isinstance(obj, dict) else {}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace")
    parser.add_argument("--graph-edition", help="Emit a versioned diagram projection for a bound graph record.")
    args = parser.parse_args()
    if args.graph_edition is not None and not args.graph_edition.strip():
        parser.error("--graph-edition must be nonempty")

    from visual_code_editor.export_json import export_diagram_json
    from visual_code_editor.render.workspace_bridge import workspace_to_site_model

    ws = load_workspace(args.workspace)
    site = workspace_to_site_model(ws)
    for key in ("tests", "diffs"):
        if key in ws.metadata:
            site[key] = ws.metadata[key]
    # Attach workspace behavioral data for scenario generation
    site["_workspace"] = {
        "lifecycles": {k: _ws_to_dict(v) for k, v in ws.lifecycles.items()},
        "stages": {k: _ws_to_dict(v) for k, v in ws.stages.items()},
        "steps": {k: _ws_to_dict(v) for k, v in ws.steps.items()},
    }
    data = export_diagram_json(site)
    if args.graph_edition is not None:
        data["edition"] = args.graph_edition
    json.dump(data, sys.stdout, separators=(",", ":"), sort_keys=True)


if __name__ == "__main__":
    if not __package__:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    main()
