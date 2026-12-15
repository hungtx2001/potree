# @hungtx2001/potree
Based on Potree by Markus Schütz (BSD-2-Clause); this fork is not the official Potree release.

Modern **ESM-only, TypeScript** point-cloud engine and WebGL 2 viewer for Potree 2.0, Potree 1.x, COPC, EPT, and LAS/LAZ datasets — with a headless core, React 19 UI suite, and optional Cesium camera synchronization.

> **Status:** `2.0.0-alpha.1` (pre-release).

## Highlights

- **ESM-only & zero globals** — no `window.Potree`, `window.THREE`, jQuery, or script-order dependencies.
- **Modular entry points** — use the full `Viewer`, the headless `core` in a custom `three.js` pipeline, the `react` UI suite, or `cesium` sync independently.
- **Scoped styling** — CSS is distributed as a separate entry point (`@hungtx2001/potree/css`) scoped to `.potree_container` with light/dark theme support.
- **Multi-format streaming** — Potree 2.0 (`metadata.json`), Potree 1.x (`cloud.js`), COPC (`*.copc.laz`), EPT (binary / LAZ / Zstandard), and LAS/LAZ decoding primitives.
- **Built-in exporters** — RFC 7946 GeoJSON (with explicit CRS transform), CSV, DXF (2D/3D), and LAS.

## Requirements

| Runtime / Dependency | Requirement |
| :--- | :--- |
| Browser | WebGL 2 (`three` r163+ removed WebGL 1) |
| Node.js | `>=20.19.0` (ESM-only package) |
| `three` | `>=0.150.0 <0.190.0` (peer dependency) |
| `react` / `react-dom` | `>=18.0.0` (optional peer; tested with React 19) |
| `cesium` | `>=1.100.0` (optional peer, only for `@hungtx2001/potree/cesium`) |
| `@ngageoint/geopackage` / `sql.js` | Optional peers, only for GeoPackage loading |

## Installation

```bash
npm install @hungtx2001/potree three

# Optional integrations
npm install react react-dom      # for @hungtx2001/potree/react
npm install cesium               # for @hungtx2001/potree/cesium
```

> If installing from a local build before publishing to npm:
> ```bash
> npm pack
> npm install ./hungtx2001-potree-2.0.0-alpha.1.tgz three
> ```

## Entry Points

| Entry | Contents | DOM / WebGL |
| :--- | :--- | :--- |
| `@hungtx2001/potree` | Full `Viewer`, scene, tools, exporters | Required at construction, not at import |
| `@hungtx2001/potree/core` | Loaders, octree/LOD, materials, renderers, measurements, exporters | Import-safe in Node; GPU objects need WebGL 2 |
| `@hungtx2001/potree/react` | React components (`PotreeViewer`, `FloatingToolbar`, `LayersPanel`, `SettingsPanel`) and `usePotree` hook | Client-only (at mount) |
| `@hungtx2001/potree/cesium` | `CesiumControls`, `CesiumPotreeOverlay` | Client-only (at mount) |
| `@hungtx2001/potree/css` | Scoped stylesheet (`dist/potree.css`) | N/A |

## Quick Start

### Full Viewer

```ts
import { Viewer, loadPointCloud } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

const container = document.getElementById('viewer')!;
const viewer = new Viewer(container); // adds the .potree_container scope class
viewer.setPointBudget(2_000_000);
viewer.setFOV(60);
viewer.setEDLEnabled(true);
viewer.setBackground('gradient');

const { pointcloud } = await loadPointCloud('/pointclouds/lion/metadata.json', 'lion');
viewer.scene.addPointCloud(pointcloud);
viewer.fitToScreen();

// Clean up when done
viewer.destroy();
```

### Headless Core (Custom `three.js` Pipeline)

```ts
import * as THREE from 'three';
import { loadPointCloud, updatePointClouds } from '@hungtx2001/potree/core';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 10000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
document.body.appendChild(renderer.domElement);

const pointclouds = [];
const { pointcloud } = await loadPointCloud('/data/metadata.json');
scene.add(pointcloud);
pointclouds.push(pointcloud);

renderer.setAnimationLoop(() => {
  updatePointClouds(pointclouds, camera, renderer);
  renderer.render(scene, camera);
});
```

### React 19

```tsx
import { PotreeViewer } from '@hungtx2001/potree/react';
import '@hungtx2001/potree/css';

export function App() {
  return (
    <div style={{ width: '100vw', height: '100vh' }}>
      <PotreeViewer
        pointcloudUrl="/data/metadata.json"
        pointcloudName="site"
        onViewerReady={(viewer) => viewer.fitToScreen()}
      />
    </div>
  );
}
```

- The canvas always fills its container; a floating top-center toolbar groups navigation, display, measurement, clipping, annotation/camera, layers, classification, and settings actions.
- Overlay drawers open on the right without resizing the render canvas. Press `Escape` to close the active panel or cancel an in-progress insertion.
- Pass `toolbar={false}` to hide the toolbar, or `showSidebar` to open the Layers drawer initially.
- For custom layouts, compose `usePotree` with `FloatingToolbar`, `LayersPanel`, and `SettingsPanel`. `usePotree` is React Strict-Mode safe, aborts the pending metadata request on URL change/unmount (a late result is disposed), and exposes a stable `destroy()`.

### Cesium Synchronization

Cesium is injected explicitly and never read from `window.Cesium`:

```ts
import { CesiumControls, CesiumPotreeOverlay } from '@hungtx2001/potree/cesium';
import * as Cesium from 'cesium';
import proj4 from 'proj4';

const projection = {
  toMap: { forward: ([x, y]: [number, number]) => proj4('EPSG:32632', 'WGS84', [x, y]) },
  toScene: { forward: ([lon, lat]: [number, number]) => proj4('WGS84', 'EPSG:32632', [lon, lat]) },
};

viewer.setCesiumViewer(cesiumViewer, projection, Cesium, {
  // Optional explicit overrides (nothing is inferred or hardcoded):
  // sceneCRS: 'EPSG:32632', utmZone: 32, datum: 'WGS84', south: false
});
```

> `CesiumControls` does not convert ellipsoidal heights to a local vertical datum; supply a projection that matches your height reference.

## Public API & Events

All entry points are typed; the tarball ships the declarations and the CSS entry
resolves to `dist/potree.css`. `Viewer`, `Scene`, `PointCloudOctree`, controls,
and tools extend the core `EventDispatcher`: `addEventListener(type, listener)`,
`removeEventListener`, `hasEventListener`, and inside the library
`dispatchEvent({ type, ...payload })`.

Common `Viewer` methods:

- Lifecycle: `destroy()` (idempotent), `setScene(scene)` (the current scene is `viewer.scene`).
- Camera: `fitToScreen(factor?, animationDuration?)`, `zoomTo(node, factor?, animationDuration?)`,
  `setCameraMode(mode)`, `setControls(controls)`, `setCesiumViewer(...)`.
- Loading: `viewer.loadPointCloud(url, name)` / the exported `loadPointCloud(url, name)`;
  add the returned `pointcloud` to `viewer.scene` or use `viewer.scene.addPointCloud(pointcloud)`.
- Display: `setPointBudget`, `setFOV`, `setEDLEnabled`, `setBackground`,
  `setPointSize`, `setPointSizing('fixed' | 'attenuated' | 'adaptive')`, `setOpacity`,
  `setClassificationVisibility(key, visible)`.
- Serialization: `async viewer.loadProject(url)` / `viewer.saveProject()` (the exported
  `LoadProject` / `SaveProject` helpers take a JSON object).

Representative `Viewer` events (the full set is declared in `dist/viewer/viewer.d.ts`):

| Event | Payload |
| :--- | :--- |
| `scene_changed` | `{ scene, oldScene }` |
| `pointcloud_added` / `pointcloud_removed` | `{ pointcloud }` |
| `focusing_started` / `focusing_finished` / `focusing_cancelled` | `{ target, reason? }` |
| `controls_changed` | `{ controls }` |
| `background_changed`, `point_budget_changed`, `fov_changed`, `use_edl_changed`, `camera_changed` | `{ viewer }` |
| `render.pass.begin` / `render.pass.end` | render-hook events |

Listeners are not removed by `Viewer.destroy()`; remove your own listeners when
your component unmounts.

## Supported Formats

| Format | Entry | Notes |
| :--- | :--- | :--- |
| Potree 2.0 octree | `metadata.json` | LOD streaming |
| Potree 1.x octree | `cloud.js` | Legacy attributes converted automatically |
| COPC | `*.copc.laz` | Requires HTTP Range & CORS on the file server |
| EPT binary | `ept.json` | Supported |
| EPT LAZ | `ept.json` + `.laz` | Decoded via LASzip worker |
| EPT Zstandard | `ept.json` + `.zst` | Decoded via zstd worker |
| Potree LAS/LAZ nodes | `cloud.js` + `data/*.las\|*.laz` | Node decoding |
| Standalone LAS/LAZ | `LASFile`, `LASDecoder` (`@hungtx2001/potree/core`) | Decoding primitives (LAS 1.0–1.2 formats 0–3; formats 9–10 rejected) |

Format detection in `loadPointCloud()` is URL-based (`metadata.json`, `cloud.js`, `ept.json`, `.copc.laz`).

## Workers, Assets & Optional Loaders

The package emits module workers for octree decoders, EPT (binary/LASzip/zstd), LAS/LAZ, and DEM workers. Modern bundlers (Vite, Webpack 5, Next.js client builds) resolve them automatically without manual file copying.

For strict CSP environments or custom asset hosts:

```ts
import { workerPool, runtime } from '@hungtx2001/potree/core';

workerPool.setWorkerUrl('DecoderWorker', new URL('./my-decoder-worker.js', import.meta.url));
workerPool.setWorkerUrl('EptZstandardDecoderWorker', '/static/potree/workers/EptZstandardDecoderWorker.js');

// Static resources (icons, skybox, textures) shipped in the package
runtime.setResourcePath('/static/potree/resources');
```

When a worker cannot be resolved, the pool throws `WorkerUnavailableError` listing registered worker names.

### GeoPackage (Optional)

GeoPackage support is not bundled by default. Install `@ngageoint/geopackage` and `sql.js`, then register them before calling `GeoPackageLoader`:

```ts
import { setGeoPackageModule } from '@hungtx2001/potree/core';
import * as gpkg from '@ngageoint/geopackage';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';

setGeoPackageModule(gpkg, sqlWasmUrl);
```

## Exporters

```ts
import { Exporters } from '@hungtx2001/potree/core';
import proj4 from 'proj4';

// RFC 7946 GeoJSON requires WGS84 lon/lat; projected coordinates require a transform
const transform = Exporters.createGeoJSONTransform(proj4, { from: 'EPSG:32632' });
const geojson = Exporters.toGeoJSON(measurements, { transform, sourceCrs: 'EPSG:32632' });

const csv = Exporters.toCSV(points, { delimiter: ',' });
const dxf2d = Exporters.toDXF(measurements, { mode: '2d' });
const dxf3d = Exporters.toDXF(points, { mode: '3d' });
const las = Exporters.toLAS(points, { scale: 0.001, offset: { x: 0, y: 0, z: 0 } });
```

GeoJSON export rejects projected input unless `transform` or `geographic: true` is provided. DXF, CSV, and LAS preserve the units, scale, and offset you pass without implicit conversion.

## SSR / Next.js

- `@hungtx2001/potree/core` is safe to import during SSR.
- `@hungtx2001/potree/react` and `@hungtx2001/potree/cesium` must be loaded on the client:

```tsx
'use client';
import dynamic from 'next/dynamic';

const PotreeViewer = dynamic(
  () => import('@hungtx2001/potree/react').then((m) => m.PotreeViewer),
  { ssr: false }
);
```

- Import `@hungtx2001/potree/css` in a client entry or layout. Set `data-theme="light"` or `data-theme="dark"` on `.potree_container` (not on `<html>`).

## Migration from Legacy Potree

| Legacy Potree | `@hungtx2001/potree` |
| :--- | :--- |
| `<script src="potree.js">`, `window.Potree` | `import { Viewer } from '@hungtx2001/potree'` |
| Global `window.THREE` | `import * as THREE from 'three'` (peer dependency) |
| jQuery UI sidebar | `@hungtx2001/potree/react` or imperative `Viewer` API |
| Copy `resources/` next to script | Bundled in package; override with `runtime.setResourcePath()` if needed |
| `Potree.loadPointCloud(url, name, cb)` | `await loadPointCloud(url, name)` or `viewer.loadPointCloud(...)` |
| `viewer.profileWindow.exportDXF()` | `Exporters.toDXF()` / `ProfileWindow` |

## Known Limitations

- **WebGL 2 only** — no WebGPU rendering pipeline.
- **No vertical-datum conversion** — heights are used as returned by the supplied projection.
- **Standalone `.las`/`.laz` files** — decoding primitives and Potree node files are supported, but there is no high-level streaming viewer loader for single `.las`/`.laz` files. LAS 1.4 point formats 9–10 are rejected (`laz-perf` limit).
- **Cesium is optional and injected** — not bundled and never resolved from globals.
- **No translations** — `Viewer.setLanguage()` is a legacy no-op kept for call-site compatibility; it warns once. UI strings are English-only in `2.0.0-alpha.1`.

## Development

```bash
npm ci                    # requires Node >= 20.19.0
npm run dev               # start Vite dev server with examples/
npm run typecheck         # tsc --noEmit
npm run lint              # oxlint src
npm test                  # vitest run (node environment)
npm run test:watch        # vitest in watch mode
npm run build             # build ESM bundles, .d.ts types, workers, and scoped CSS
npm run package:validate  # publint + are-the-types-wrong (esm-only)
```

### Browser tests and the optional Cesium runtime

Cesium is an optional peer and is not installed into the repository's
`node_modules`. The N09 camera/Cesium browser test needs the pinned runtime; it
is provisioned into a private, gitignored cache (default `.cache/cesium`) without
mutating shared dependencies or using OS-specific `/tmp`/`tar` paths:

```bash
npm run cesium:prepare    # npm install --prefix .cache/cesium (Linux, macOS, Windows)
npm run test:cesium       # build + provision + camera-cesium.spec.ts
npm run test:browser      # build + provision + full Playwright suite
```

- Override with `POTREE_CESIUM_VERSION` (default `1.127.0`) and
  `POTREE_CESIUM_CACHE` (default `<repo>/.cache/cesium`).
- If the runtime is absent the N09 test fails with the exact
  `npm run cesium:prepare` command instead of silently skipping.
- On Windows the cache path is
  `.cache\cesium\cesium-1.127.0\node_modules\cesium\Build\Cesium`; PowerShell
  environment assignment is `$env:POTREE_CESIUM_CACHE='D:\potree-cache\cesium'`.
- `node scripts/gpu-probe.mjs` prints the Chromium WebGL renderer;
  add `--require-hardware` to fail on SwiftShader/llvmpipe. See
  [docs/release/GPU-ACCEPTANCE.md](docs/release/GPU-ACCEPTANCE.md) before any
  physical-GPU acceptance claim.

### Examples & Docs

- Examples (served via `npm run dev`):
  - [examples/modern_viewer.html](examples/modern_viewer.html)
  - [examples/react_demo.html](examples/react_demo.html)
  - [examples/standalone_core.html](examples/standalone_core.html)
- Architecture & lifecycle:
  - [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
  - [docs/LIFECYCLE.md](docs/LIFECYCLE.md)
- Build output layout: `dist/{potree,core,react,cesium}.js`, `dist/*.d.ts`, chunk/worker/wasm assets, `dist/potree.css`, and `resources/`.
- Release validation: [docs/release/GPU-ACCEPTANCE.md](docs/release/GPU-ACCEPTANCE.md)
  and `docs/functional-audit/agents/release-readiness-completion.md` (package
  audit, tarball contents, sizes and fresh-install evidence).

## License & Credits

`@hungtx2001/potree` is developed and maintained by **hungtx2001**, built upon and modernized from the original [Potree](https://github.com/potree/potree) project created by **Markus Schütz** at TU Wien (Scanopy project). Distributed under the **BSD-2-Clause** license. Three.js is by Mr.doob and contributors. See [LICENSE](LICENSE) and `resources/LICENSE`.
