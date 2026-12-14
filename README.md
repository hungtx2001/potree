# Potree 2.0

Modern TypeScript/ESM point-cloud engine for Potree 2.0 metadata, Potree 1.x, COPC, EPT,
LAS/LAZ nodes, with a WebGL2 viewer, headless core, React 19 UI suite and optional Cesium
camera synchronization.

> **Release status:** `2.0.0-alpha.1`. Commands below use the local tarball
> (`npm install ./potree-2.0.0-alpha.1.tgz`) until a release is published.

## Requirements

| Runtime | Requirement |
| :--- | :--- |
| Browser | WebGL 2 (three.js r163+ removed the WebGL 1 renderer) |
| Node.js | `>=20.19.0` for `require()`/CJS type resolution (ESM-only dependencies are loaded through Node's synchronous ESM support) |
| three | `>=0.150.0 <0.190.0` (peer dependency) |
| React | 18+ (optional peer; the suite is tested with React 19) |
| Cesium | 1.100+ (optional peer, only for `@hungtx2001/potree/cesium`) |

No global `window.Potree`, `window.THREE`, jQuery or script-order dependency is used. Import the
package through a bundler or native ESM; CSS is a separate, scoped entry point.

## Installation

```bash
# from the built tarball (package not published yet)
npm install ./potree-2.0.0-alpha.1.tgz three

# after a release is approved
npm install @hungtx2001/potree three

npm install react react-dom      # only for potree/react
npm install cesium               # only for potree/cesium
```

## Public entry points

| Entry | Content | Needs DOM/WebGL |
| :--- | :--- | :--- |
| `@hungtx2001/potree` | Full Viewer, scene, tools, exporters | at construction, not at import |
| `@hungtx2001/potree/core` | Loaders, octree/LOD, materials, renderers, measurements, exporters | only for rendering/tools that create GPU objects |
| `@hungtx2001/potree/react` | React 19 components and hooks | at mount |
| `@hungtx2001/potree/cesium` | `CesiumControls`, `CesiumPotreeOverlay` | at mount |
| `@hungtx2001/potree/css` | Scoped stylesheet (`dist/potree.css`) | n/a |

`@hungtx2001/potree/core` is import-safe in Node (no top-level `document`/`window` access). Rendering and
GPU-backed tools require a real WebGL 2 context. `@hungtx2001/potree/react` and `@hungtx2001/potree/cesium` must be
rendered on the client; use a dynamic client-only import in Next.js (`ssr: false`).

## Quick start

### Full viewer

```js
import { Viewer, loadPointCloud } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

const container = document.getElementById('viewer');
const viewer = new Viewer(container);          // adds the .potree_container scope class
viewer.setPointBudget(2_000_000);
viewer.setFOV(60);
viewer.setEDLEnabled(true);
viewer.setBackground('gradient');

const { pointcloud } = await loadPointCloud('/pointclouds/lion/cloud.js', 'lion');
viewer.scene.addPointCloud(pointcloud);
viewer.fitToScreen();

// later
viewer.destroy();
```

`Viewer` supports `setBackground`, `setPointBudget`, `setEDLEnabled`, `setFOV`, `fitToScreen`,
`loadPointCloud`, `setCesiumViewer`, `destroy`, plus the scene/tool APIs used by the React suite.

### Headless core (custom three.js pipeline)

```js
import * as THREE from 'three';
import { loadPointCloud, updatePointClouds } from '@hungtx2001/potree/core';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 10000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
document.body.appendChild(renderer.domElement);

const pointclouds = [];
const { pointcloud } = await loadPointCloud('/data/cloud.js');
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
        pointcloudUrl="/data/cloud.js"
        pointcloudName="site"
        onViewerReady={(viewer) => viewer.fitToScreen()}
      />
    </div>
  );
}
```

The canvas always fills the container. A floating top-center toolbar groups navigation,
display, measurement, clipping, annotation/camera, layers, classification and settings actions;
selecting a group opens a second sub-bar. One overlay drawer opens at a time on the right
(320px, 12px inset) and never resizes the render area. `showSidebar` still works as a
compatibility prop and opens the Layers drawer initially; `toolbar={false}` hides the toolbar.
Escape closes the top panel (profile, then drawer) and otherwise cancels insertion.

Lower-level composition with `usePotree` is still supported: render `FloatingToolbar`,
`LayersPanel` and `SettingsPanel` yourself inside the same relative container. `PotreeSidebar`
remains exported as a deprecated thin wrapper around the Layers drawer for existing consumers.

`usePotree` creates exactly one `Viewer` per mounted container, is Strict-Mode safe, cancels the
in-flight point-cloud load on URL change/unmount, and exposes a stable `destroy()`. Option
changes do not recreate the viewer. `PotreeViewer` is a convenience wrapper with its own
container and optional toolbar.

### Cesium

Cesium is injected explicitly; the integration never reads `window.Cesium`.

```ts
import { CesiumControls, CesiumPotreeOverlay } from '@hungtx2001/potree/cesium';
import * as Cesium from 'cesium';
import proj4 from 'proj4';

const projection = {
  toMap:   { forward: ([x, y]) => proj4('EPSG:32632', 'WGS84', [x, y]) },
  toScene: { forward: ([lon, lat]) => proj4('WGS84', 'EPSG:32632', [lon, lat]) },
};

viewer.setCesiumViewer(cesiumViewer, projection, Cesium, {
  // Optional explicit overrides; nothing is inferred or hardcoded.
  // sceneCRS: 'EPSG:32632', utmZone: 32, datum: 'WGS84', south: false
});
```

`CesiumControls` synchronizes the Cesium camera into the projected scene space and back. It does
not convert ellipsoidal heights to a local vertical datum; supply a projection that already
represents your height reference.

## Workers and assets

Loaders use a named worker registry. The package build emits worker assets and registers
module-worker factories for point-cloud decoders, EPT (binary/LASzip/zstd), LAS/LAZ and DEM
workers. In bundlers that support `new Worker(new URL(...), { type: 'module' })` (Vite,
Webpack 5, Next.js client build) this works without copying files.

```js
import { workerPool, runtime } from '@hungtx2001/potree/core';

// Strict CSP that forbids Blob workers, or a custom asset host:
workerPool.setWorkerUrl('DecoderWorker', new URL('./my-decoder-worker.js', import.meta.url));
workerPool.setWorkerUrl('EptZstandardDecoderWorker', '/static/potree/workers/EptZstandardDecoderWorker.js');

// Resources (icons, skybox, textures) shipped with the package:
runtime.setResourcePath('/static/potree/resources');
```

When a worker is unavailable, the pool throws `WorkerUnavailableError` with the registered names
instead of silently requesting a page-relative 404. The built-in Blob fallback exists only for
the two octree decoders; configure explicit URLs for strict-CSP environments or for EPT/LAS
workers.

GeoPackage support is an optional, injected integration and is not part of the default module
graph. Install `@ngageoint/geopackage`/`sql.js` yourself and register them:

```js
import { setGeoPackageModule } from '@hungtx2001/potree/core';
import * as gpkg from '@ngageoint/geopackage';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
setGeoPackageModule(gpkg, sqlWasmUrl);
```

`GeoPackageLoader.loadBuffer()` throws an actionable error until this is called. Shapefile
loading uses the `shapefile` dependency through the normal module graph.

## Supported formats

| Format | Entry | Status |
| :--- | :--- | :--- |
| Potree 2.0 octree | `metadata.json` | supported (LOD streaming); browser-tested against the public `potree.org/pointclouds/lion` dataset, including non-root LOD nodes |
| Potree 1.x octree | `cloud.js` | supported (legacy attributes converted) |
| COPC | `*.copc.laz` | supported (HTTP Range) |
| EPT binary | `ept.json` | supported |
| EPT LAZ | `ept.json` + `.laz` | supported (LASzip worker) |
| EPT zstandard | `ept.json` + `.zst` | supported (zstd worker) |
| Potree LAS/LAZ node files | `cloud.js` + `data/*.las|*.laz` | supported node decoding |
| Standalone LAS/LAZ files | `LASFile`, `LASDecoder` from `@hungtx2001/potree/core` | decoding primitives (LAS 1.0-1.2 formats 0-3, plus LAZ node files); formats 9-10 are rejected |

Format detection in `loadPointCloud()` is URL-based (`metadata.json`, `cloud.js`, `ept.json`,
`.copc.laz`). Relative URLs resolve against the document. HTTP Range and CORS must be enabled by
the dataset server for COPC.

## Exporters

```ts
import { Exporters } from '@hungtx2001/potree/core';
import proj4 from 'proj4';

// RFC 7946 GeoJSON requires WGS84 lon/lat; projected coordinates need a transform.
const transform = Exporters.createGeoJSONTransform(proj4, { from: 'EPSG:32632' });
const geojson = Exporters.toGeoJSON(measurements, { transform, sourceCrs: 'EPSG:32632' });

const csv = Exporters.toCSV(points, { delimiter: ',' });
const dxf2d = Exporters.toDXF(measurements, { mode: '2d' });
const dxf3d = Exporters.toDXF(points, { mode: '3d' });
const las = Exporters.toLAS(points, { scale: 0.001, offset: { x: 0, y: 0, z: 0 } });
```

GeoJSON output is rejected for projected input when neither `transform` nor `geographic: true`
is supplied, instead of emitting invalid coordinates. DXF/CSV/LAS preserve the units and
scale/offset you pass; no implicit unit conversion is performed.

## SSR / Next.js

- `@hungtx2001/potree/core` can be imported during SSR.
- `@hungtx2001/potree/react` / `@hungtx2001/potree/cesium` must be client-only:

```tsx
'use client';
import dynamic from 'next/dynamic';
const PotreeViewer = dynamic(() => import('@hungtx2001/potree/react').then((m) => m.PotreeViewer), { ssr: false });
```

- Import `@hungtx2001/potree/css` from a client entry or layout. The compiled CSS is scoped to
  `.potree_container`; set `data-theme` on that container, not on `<html>`, for light/dark mode.

## Migration from legacy Potree

| Legacy | Potree 2.0 |
| :--- | :--- |
| `<script src="potree.js">`, `window.Potree` | `import { Viewer } from '@hungtx2001/potree'` |
| global `THREE` | `import * as THREE from 'three'` (peer) |
| jQuery UI panels | React suite (`@hungtx2001/potree/react`) or the imperative viewer |
| copy `resources/` next to the script | resources ship in the package; set `runtime.setResourcePath()` if your bundler does not expose them |
| `Potree.loadPointCloud(url, name, cb)` | `await loadPointCloud(url, name)` or `viewer.loadPointCloud(...)` |
| `viewer.profileWindow.exportDXF()` | `Exporters.toDXF()` / `ProfileWindow` created by the viewer |

## Known limitations

- **No WebGPU pipeline.** Rendering is WebGL 2 only.
- **No vertical-datum conversion.** Heights are whatever the projection returns; ellipsoidal
  and orthometric heights are not interchangeable.
- **No streaming high-level API for standalone `.las`/`.laz` files.** Decoding primitives and
  Potree node files are supported; a single-file viewer loader is not implemented. The LAZ
  worker rejects LAS 1.4 point formats 9-10 (laz-perf limit); formats 0-3 and 6-8 are decoded
  by the appropriate node/EPT/COPC paths.
- **Potree 2.0 browser coverage uses a remote public dataset.** The browser matrix streams
  `https://potree.org/pointclouds/lion/metadata.json` through a local proxy and asserts rendered
  pixels plus a non-root LOD node. There is no checked-in 2.0 fixture, so those tests require
  network access; offline CI must supply a mirror via the same `/potree-lion` proxy contract.
- **Cesium is optional and injected.** `@hungtx2001/potree/cesium` does not bundle Cesium and does not
  look up a global.
- **Bundle size.** The `core` entry exports the full engine; use a tree-shaking bundler and
  import only the entry you need. Local benchmark numbers are recorded in the release report,
  not in this README.
- **Performance parity is measured, not guaranteed.** Software-renderer (SwiftShader) runs on the
  same dataset are in [docs/acceptance/legacy-benchmark.md](docs/acceptance/legacy-benchmark.md):
  the legacy branch loads faster but renders slower and retains more memory across load/remove
  cycles. GPU frame times remain `PENDING_PC_VERIFICATION`; do not assume identical numbers.
- WebGL context loss, driver limits and very large datasets depend on the browser/GPU; the
  viewer reports failures through `postMessage`/console rather than hiding them.

## Development

```bash
npm ci
npm run typecheck
npm test                 # unit tests (vitest)
npm run build            # ESM + CJS + .d.ts/.d.cts + scoped CSS
npm run test:browser     # Playwright + real datasets (WebGL2 via SwiftShader)
npm run package:validate # publint + are-the-types-wrong
node scripts/verify-package.mjs  # npm pack + external consumer projects
npm run benchmark        # load/frame/heap artifact on the current machine
npm run benchmark:pc -- --label rtx2060  # hardware-only, fails on SwiftShader
npm run acceptance:pc    # Windows/GPU: env checks, build, browser suite, hardware benchmark
```

Architecture and ownership: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/LIFECYCLE.md](docs/LIFECYCLE.md). Benchmark details: [benchmarks/README.md](benchmarks/README.md).
Acceptance evidence: [architecture review](docs/acceptance/architecture-review.md),
[feature parity matrix](docs/acceptance/feature-parity-matrix.md),
[GIS correctness](docs/acceptance/gis-correctness.md),
[legacy benchmark](docs/acceptance/legacy-benchmark.md).

Package layout: `dist/{potree,core,react,cesium}.{js,cjs}` plus chunk/worker assets, `dist/*.d.ts`
and `dist/*.d.cts`, `dist/potree.css`, and `resources/`.

## License and credits

Potree was created by Markus Schütz at TU Wien (Scanopy project) and is distributed under the
BSD-2-Clause license. Potree 2.0 modernization and WebODM-related fixes are derived from the
`hungtx2001/potree` project and its `feature/webodm-sync` branch. Three.js is by Mr.doob and
contributors. See `LICENSE` and `resources/LICENSE`.
