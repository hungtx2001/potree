# Task: Package resources and asset delivery

Repo /home/ubuntu/dev/potree, branch refactor/npm-package, baseline e371c1af, shared current worktree.

You own:
- src/core/runtime/runtime.ts and new asset-resolution modules under src/core/runtime/
- resource path call sites in src (icons/textures/compass/annotation/shapefiles) if a real defect is found
- vite.config.js build asset handling
- tests/browser/assets.spec.ts (create), tests/browser/assets.html/main.js if needed
- examples/** only for asset-base demonstration
Do NOT edit package.json, dist, docs/functional-audit, README, or tests/browser/camera-cesium* (other workers own them).
Never git checkout/reset/commit/push; never npm install; use small `edit` hunks.

## Work
1. Inventory every runtime asset used by supported features: icons, textures/skybox, compass/NavigationCube, annotation assets, languages, models, shapefiles, CSS, shaders, workers, WASM/decoder binaries. List actual source references and whether each resolves from the shipped tarball.
2. Verify/fix asset resolution for:
   - Vite library consumer and dev examples
   - React and vanilla mounts
   - Webpack 5
   - Next.js client component
   - deployment under a subpath
   - custom asset base URL via runtime.setResourcePath
   - CDN/static hosting
   No absolute dev paths. No 404 for assets required by supported features; optional/legacy assets must be explicitly documented.
3. Build a browser asset test against the packed tarball or built dist that records every network response and fails on 404 for required assets, including a subpath and a custom base URL case. Missing resources should be fixed at resolution/package level, not hidden by a fixture copy.
4. Do not change UI design.

## Acceptance
- Exact asset inventory table with source reference, shipped path, resolution method, test result.
- `npx tsc --noEmit`, `npm run build`, scoped Playwright asset spec.
- Report `docs/functional-audit/agents/package-assets-completion.md` with commands, 404 list before/after, and remaining optional assets. Do not edit final reports.
- No PASS if any supported-feature asset still 404s.
