# Visual Code Editor

An interactive visualization of a codebase and its workflows in two linked views, organizational
structure (clusters, systems, modules, files) and behavioral lifecycles (lifecycles, stages, steps),
with a live Code canvas that browses code assets and answers questions about what it shows.

- `app/`: the SolidJS user interface.
- `server/`: the watcher, a small HTTP server for the activity pages, the prompt API and live events
  (port 3001 unless `WATCHER_PORT` is set).
- `src/visual_code_editor/`: the Python workspace model and the export of diagram JSON.
- `e2e/`, `tests/`: browser tests, TypeScript unit tests and Python tests.

## Requirements

Node.js 20 or later and npm; Python 3.12 or later for the Python package and its tests.

## Install, build and run

    npm ci
    npm run build
    npm run serve        # the built app at http://localhost:8742

`npm run dev` starts the Vite development server, and `npm run dev:watcher` starts the watcher.

## Test

    npm run typecheck
    npm run test:unit

One unit test runs the external semantic profiler to check the function size budget. It skips, with
a message, when no `profiler` executable is on the path; set `SEMANTIC_PROFILER` to its path to run it.
With the profiler, it currently reports one violation: the `AppShell` component function in
`app/components/AppShell.tsx` is longer than the 800-line budget in `semantic-profile.json`.

Browser tests drive the built app, so build and serve it first (see above), then in another terminal:

    npx playwright install chromium
    npx playwright test e2e/code-canvas.spec.ts     # or any other file under e2e/

The visual regression spec compares full-frame screenshots with the Linux baselines in
`e2e/visual-regression.spec.ts-snapshots/`, so it passes only on Linux. The workflow in
`.github/workflows/visual-regression.yml` runs it, and its manual run with `update_snapshots`
refreshes the baselines from the runner.

Python tests, in a virtual environment:

    python -m venv .venv
    python -m pip install -e . pytest
    python -m pytest tests --ignore=tests/e2e

`tests/e2e` drives a generated diagram site (`DIAGRAM_SITE_DIR`), which this repository does not build, so it is left out.

## Regenerate the sample diagram

    WORKSPACE_JSON=/path/to/workspace.json npm run regenerate

This needs a POSIX shell, and it overwrites `public/data/diagram.json`.

## License

MIT, Copyright (c) 2026 Oulipoly LLC (see `LICENSE`). Bundled fonts, the gsap dependency and the host
adapter files are described in `THIRD_PARTY_NOTICES.txt`.
