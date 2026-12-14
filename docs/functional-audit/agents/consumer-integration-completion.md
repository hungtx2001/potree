# Production consumer integration from the npm tarball

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline
`e371c1af`. Shared worktree; this worker changed only `tests/consumer/**` and
this report. No `src/**`, `dist`, `package.json`, `README`, `tests/browser` or
final audit edits; no install into the repo root `node_modules`; no git
checkout/reset/commit/push.

## Artifact under test

```text
cd /home/ubuntu/dev/potree
npm pack --ignore-scripts --pack-destination /tmp
  /tmp/hungtx2001-potree-2.0.0-alpha.1.tgz
  sha1 47185cdcd010df47959e3145e72338539b40cca8
  4,341,330 bytes (8.6 MB unpacked), 384 entries
  package/dist/** 157 .d.ts, package/resources/** 200 files
  zero pointclouds fixtures, zero src/** entries
```

Every consumer installs that file (a real copy under
`tests/consumer/node_modules/@hungtx2001/potree`, 9.4 MB, no `src/`) and
imports `@hungtx2001/potree`, `/core`, `/react` and `/css`. Fixtures are served
from the repo `pointclouds/lion_takanawa/cloud.js` and
`lion_takanawa_las/cloud.js` by a local static server; they are not bundled or
copied into the package.

## Compatibility matrix

| Consumer | Build | Mount and data proof | Lifecycle proof | Result |
| --- | --- | --- | --- | --- |
| Vite 5.4.21 + vanilla JS | PASS | `cloud.js` loads, 1 canvas, non-background pixels above the 0.5% threshold; second cloud and scene switch also above | 640x360 resize, distance, area and height tools insert/cancel, save→remove→load restores 1 cloud, destroy→0 canvases and 0 document keydown→re-init | PASS |
| Vite 5.4.21 + React 19.2 | PASS | lion loads, 1 canvas, non-background pixels above the 0.5% threshold; second route `lion_las` also above | real toolbar `Display` → `Elevation colours` changes the shading attribute, and `Measurements` → `Distance measurement` creates a measurement, resize, save/load restores 1 cloud, unmount 0 canvases and 0 document keydown, re-mount 1 canvas | PASS |
| Webpack 5.113 production | PASS | lion loads, 1 canvas, non-background pixels above the 0.5% threshold | vanilla probe, single canvas | PASS |
| Next.js 16.5.1 client-only | PASS (`output: 'export'`) | exported HTML has only the `loading client-only viewer` placeholder; browser mounts lion, 1 canvas, non-background pixels above the 0.5% threshold | `dynamic(..., { ssr: false })`, save/load restores 1 cloud, distance tool starts; no SSR `window`/`Worker` failure in build or page | PASS |
| Subpath `/deploy/sub/app/` + custom base | PASS | `runtime.setResourcePath('/custom/potree-resources')`; lion loads, 1 canvas, non-background pixels above the 0.5% threshold | app chunks served under subpath, navigation/compass/matcap assets and decoder worker under custom base; no 404 | PASS |

No PASS is derived from build success alone: each row above required a browser
mount with a real fixture and non-background rendered pixels (WebGL 2,
Chromium/SwiftShader).

## Exact commands and results

```sh
cd /home/ubuntu/dev/potree/tests/consumer
npm install --no-audit --no-fund        # 203 packages, tarball dependency
npm run build                           # exit 0
npx playwright test                     # 5 passed (30.2s) on the final tree
```

`npm run build` runs, in order:

```text
npm run build:vanilla   PASS (vite 5.4.21, 4.50s)
npm run build:react     PASS (vite 5.4.21, 5.44s)
npm run build:webpack   PASS (webpack compiled with 3 warnings, no errors)
npm run build:next      PASS (compiled, type-checked, static routes / and /_not-found)
npm run build:subpath   PASS (vite 5.4.21, 4.57s)
```

Webpack warnings are only performance-size warnings for the engine bundle and
worker chunks. Vite emits the existing >500 kB chunk advisory. Next exports
`index.html` with the client-only loading placeholder, so the dynamic component
was not evaluated during SSR/build.

Focused runs during development: vanilla 1 passed, React 1 passed, Webpack 1
passed, Next 1 passed, subpath 1 passed; final full run 5/5.

## Errors and network

For all five consumers: `pageErrors: []`, `consoleErrors: []`,
`failedRequests: []`, `httpErrors: []`, and the server's
`results/{consumer}-404.log` is absent/empty. Registered page errors arrays are
also empty.

Console messages observed are non-error informational logs only, e.g. three.js
`initializing three.js 186`, `shader compile duration`, and the three.js Clock
deprecation warning (Webpack consumer).

The subpath consumer recorded actual asset requests, all HTTP 200:
`/deploy/sub/app/assets/index-*.js`, `index-*.css`, worker assets, then
`/custom/potree-resources/icons/close.svg`, `icons/eye_2.png`,
`images/compas.svg`, `textures/navigation/{F,B,L,R,D,U}.png`,
`textures/matcap/matcap.jpg`, and `BinaryDecoderWorker-*.js`.

## Evidence

- Per-consumer JSON: `tests/consumer/results/{vite-vanilla,vite-react,webpack5,nextjs,subpath}.json`
  (also attached to the Playwright test as `testInfo.attach`).
- Screenshots: `/tmp/potree-consumer-vite-vanilla.png`,
  `/tmp/potree-consumer-vite-react.png`, `/tmp/potree-consumer-webpack5.png`,
  `/tmp/potree-consumer-nextjs.png`, `/tmp/potree-consumer-subpath.png`.
- Reproduction and raw asset list: `tests/consumer/REPORT.md`.

## Source defect exposed (not fixed here)

`DeviceOrientationControls` registers two permanent `window` listeners in its
constructor and has no disconnect path:
`src/core/navigation/DeviceOrientationControls.ts:28-36`.
`Viewer` constructs one per instance (`src/viewer/viewer.ts:1678-1683`) and
`destroy()` never removes them. Instrumented balance across the React sequence
first → second → blank → first mount: `deviceorientationabsolute` and
`orientationchange` go 1 → 2 → 2 → 3. That is one leaked pair per Viewer
lifecycle, i.e. every mount/unmount or route switch. All app-scoped listeners we
can attribute correctly are balanced: document `keydown` is 1 while mounted and
0 after unmount, and 0 after vanilla `destroy()`.

## Consumer-side caveats (not package defects)

- Webpack 5.113 auto-discovers the repo `tsconfig.json` and applies its
  `@hungtx2001/potree` → `src/**` paths, which would silently compile source
  instead of the tarball. The Webpack consumer sets `resolve.tsconfig: false` and
  disables built-in TypeScript resolution. Next.js has the same hazard, so the
  Next app has its own local `tsconfig.json`.
- Webpack emits 150 `.d.ts`-derived `.ts` asset files into its output because of
  its new TypeScript asset handling when it reads the package declarations. They
  are not requested by the page; the runtime bundle and all fixtures/assets
  behave correctly. This is Webpack output noise, not a package runtime issue.
