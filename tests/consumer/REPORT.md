# Consumer compatibility matrix — packed tarball only

All apps resolve `@hungtx2001/potree` from
`node_modules/@hungtx2001/potree`, installed from
`tests/consumer/cache/hungtx2001-potree-2.0.0-alpha.1.tgz`. `npm run pack:fixture`
(alias of `node prepare.mjs`) packs the repo into that gitignored cache; no app
imports `src/**` and no absolute developer path is involved.
Fixtures are served from the repo `pointclouds/` directory by the test server,
never bundled into an app or copied into the tarball.

## Matrix

| Consumer | Build | Mount + data | Lifecycle checks | Result |
| --- | --- | --- | --- | --- |
| Vite 5 + vanilla JS | PASS (Vite 5.4.21) | lion cloud.js, 2 clouds, scene switch, lit pixels above 0.5% threshold | resize, distance/area/height tools, project round-trip, destroy/re-init | PASS |
| Vite 5 + React 19 | PASS (plugin-react 4.7.0) | lion cloud.js, lit pixels above 0.5% threshold | route switch first/second/blank, toolbar distance click, save/load, unmount (0 canvas), re-mount | PASS |
| Webpack 5.113 | PASS (production mode) | lion cloud.js, lit pixels above 0.5% threshold | single canvas, real toolbar-free vanilla probe | PASS |
| Next.js 16.5.1 client-only | PASS (`output: 'export'`) | lion cloud.js, lit pixels above 0.5% threshold | `dynamic(..., { ssr:false })`, save/load, distance tool; exported HTML has loading placeholder, no window/worker failure | PASS |
| Subpath + custom asset base | PASS (Vite 5.4.21) | app under `/deploy/sub/app/`, lion cloud.js, lit pixels above 0.5% threshold | `runtime.setResourcePath('/custom/potree-resources')`; navigation/compass/matcap assets and worker assets all 200 | PASS |

No consumer produced a page error, console error, failed request, or HTTP >= 400
response. The exhaustive server-side 404 logs (`results/*-404.log`) are empty.

## Commands

```sh
cd /home/ubuntu/dev/potree/tests/consumer
npm run pack:fixture              # npm pack --ignore-scripts -> cache/
npm install --no-audit --no-fund   # tarball dependency
npm run build                      # exit 0, all five builds
npx playwright test                # 5 passed
# individual commands
npm run build:vanilla
npm run build:react
npm run build:webpack
npm run build:next
npm run build:subpath
```

`npm run build` results: Vite vanilla, React and subpath built cleanly;
Webpack 5 compiled with 3 performance-size warnings and no errors; Next.js
compiled, type-checked and statically exported `/` with no SSR `window` or
`Worker` failure. Build fog: Webpack's own `experiments.typescript` is turned
off and `resolve.tsconfig: false` is set so Webpack 5.113 does not auto-apply
the repo's `tsconfig.json` `paths` (which point at `src/**`). That was a
consumer-harness hazard, not a package defect.

## Evidence

Per-consumer JSON: `results/{vite-vanilla,vite-react,webpack5,nextjs,subpath}.json`
(`testInfo.attach` carries the same payloads).

Screenshots: `/tmp/potree-consumer-vite-vanilla.png`,
`/tmp/potree-consumer-vite-react.png`, `/tmp/potree-consumer-webpack5.png`,
`/tmp/potree-consumer-nextjs.png`, `/tmp/potree-consumer-subpath.png`.

Observed assets in the subpath case:

```text
/deploy/sub/app/assets/index-DaLgFXzW.js
/deploy/sub/app/assets/index-yUY-jeAJ.css
/deploy/sub/app/assets/BinaryDecoderWorker-...js
/custom/potree-resources/icons/close.svg
/custom/potree-resources/icons/eye_2.png
/custom/potree-resources/images/compas.svg
/custom/potree-resources/textures/navigation/{F,B,L,R,D,U}.png
/custom/potree-resources/textures/matcap/matcap.jpg
```

## Known source defect (not fixed here; src/** not owned)

`DeviceOrientationControls` registers two permanent `window` listeners
(`deviceorientationabsolute` and `orientationchange`) in its constructor and has
no disconnect path. `Viewer` constructs one per instance and `destroy()` never
removes them (`src/core/navigation/DeviceOrientationControls.ts:28-36`,
`src/viewer/viewer.ts:1678-1683`). Instrumented count across React
first → second → blank → first mounts: 1 → 2 → 2 (blank) → 3. Every
mount/destroy cycle leaks two window listeners. Page-scoped `keydown` listeners
are balanced: 1 while mounted, 0 after unmount, 0 after vanilla `destroy()`.
