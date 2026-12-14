# Task: Production consumer integration from npm tarball

Repo /home/ubuntu/dev/potree, branch refactor/npm-package, baseline e371c1af, shared current worktree.

You own:
- tests/consumer/** (new independent sample apps/fixtures), tests/consumer report
- docs/functional-audit/agents/consumer-integration-completion.md
Do NOT edit src/**, package.json, dist, README, tests/browser or final audit docs. Never git checkout/reset/commit/push; never install into the Potree repo node_modules. Use /tmp or tests/consumer workspace only; `npm pack` to /tmp.

## Work
Build real consumers from the packed tarball, never importing Potree source:
1. Vite + vanilla JS: load the real lion_takanawa fixture, use main tools, multiple clouds, scene switch, viewer resize, save/load project, destroy and re-init. Track page errors, console errors, failed requests, listeners/leaks.
2. Vite + React: mount/unmount PotreeViewer, route switch (two views), resize, toolbar tools, project save/load, destroy; verify no stale listeners or duplicate canvases.
3. Webpack 5 consumer: production build + browser mount.
4. Next.js client-only consumer: `dynamic(..., { ssr:false })` build and mount; assert no `window`/worker import failure during SSR/build.
5. Subpath deployment and custom asset base: serve build under a subpath and set runtime.setResourcePath to a custom static base; assert required assets load and no 404.
6. Test tarball only (copy `pointclouds` fixture or serve it externally as needed). Record package size and files.
If a consumer exposes a source defect, report it to main; only fix your consumer code. Do not weaken tests.

## Acceptance
- Compatibility matrix: Vite vanilla, Vite React, Webpack 5, Next.js client, subpath/custom base.
- Exact commands and results, console/network error lists, screenshots or DOM evidence.
- Report path above. No PASS from build success alone: each consumer must mount and load data.
