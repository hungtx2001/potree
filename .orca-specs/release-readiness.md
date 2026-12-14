# Task: Dependency portability, docs and release validation

Repo /home/ubuntu/dev/potree, branch refactor/npm-package, baseline e371c1af, shared current worktree.

You own:
- package.json and package-lock.json
- tests/browser/camera-cesium.spec.ts and new scripts/tests for Cesium fixture provisioning
- scripts/** (new release/fixture tooling)
- README.md, docs/ARCHITECTURE.md, docs/LIFECYCLE.md, docs/release/** (new)
- docs/functional-audit/agents/release-readiness-completion.md
Do NOT edit src/** or tests owned by other workers, dist, or final functional-audit reports. Never git checkout/reset/commit/push.

## Work
1. Remove environment coupling: `/tmp/cesiumpkg`, absolute filesystem paths, undeclared deps, manual files. Add a reproducible Cesium 1.127 test provisioning strategy that works on Linux and Windows without mutating shared node_modules unexpectedly. A fresh checkout must install/build/test from documented commands. Do not silently skip a required N09 test when the dependency is missing: provision it or fail with a clear actionable error.
2. Audit package.json exports/files/peer/deps/scripts. Validate `publint`, `attw --pack`, `npm pack` contents: no datasets, caches, temp/dev artifacts; report package and unpacked size. Verify declarations resolve and CSS export works.
3. Verify package scripts and examples for Vite/React/vanilla; run release gates: typecheck, build, unit, package validation. Browser E2E and consumer matrix are run by other workers; consume their reports when present, do not duplicate.
4. Complete integration docs: installation, quick start, vanilla, React, Cesium, asset configuration, worker/WASM configuration, dataset loading, public API/events, lifecycle/disposal, formats, known limitations, migration from Potree legacy. Every code example must work with the actual tarball; no claims for unsupported features.
5. Prepare `docs/release/GPU-ACCEPTANCE.md` for Windows PC physical-GPU verification; explicitly mark software-WebGL-only evidence.

## Acceptance
- Exact commands/results for publint, attw, npm pack, tarball file audit, fresh-install dry run.
- Cesium provisioning verified from a clean cache path on Linux; document Windows path handling.
- Report path above plus updated docs. Do not mark physical GPU PASS.
