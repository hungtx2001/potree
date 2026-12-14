# Task: Public API and TypeScript contract review

Repo /home/ubuntu/dev/potree, branch refactor/npm-package, baseline e371c1af, shared current worktree.

You own:
- src/index.ts, src/core/index.ts, src/react/index.ts, src/cesium/index.ts
- exported declarations/types under src that are part of the public surface
- tests/core/public-api.test.ts (create) and tests/consumer-api/ type fixtures if needed
Do NOT edit package.json (release worker owns it), dist, README/docs, tests/browser, or runtime asset resolution. Never git checkout/reset/commit/push; never npm install; use small `edit` hunks.

## Work
1. Enumerate the actual public API from the barrels + generated `.d.ts`: Viewer construction/options/events, loadPointCloud, Scene management, camera controls, measurement, clipping, profile, annotation, rendering settings, events, React PotreeViewer props, Cesium injection, destroy/dispose. Compare docs claims and implementation signatures.
2. Verify every documented symbol is exported, typed and reachable; no accidental internal exports; no declaration-only mismatch. Check `Viewer` event overloads, callback types, Promise contracts and dispose semantics.
3. Only fix real defects/contract inconsistencies. Do not rename working APIs for style.
4. Add a type-level/runtime API contract test (vitest) that imports the public barrels and constructs/validates representative APIs without a GPU canvas where possible; add a `tsc` fixture if useful.

## Acceptance
- API inventory table: symbol, export path, declarations, doc reference, status.
- `npx tsc --noEmit`, `npm run build`, scoped vitest.
- Report `docs/functional-audit/agents/public-api-completion.md` with exact changed symbols and remaining doc mismatches. Do not edit final reports.
