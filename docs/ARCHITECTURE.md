# Architecture

Potree2 is split by dependency direction, not by file location alone.

```
potree/react, potree/cesium        adapters (optional peers)
        │
potree (full viewer) ── viewer tools, navigation, UI scene tree
        │
potree/core ── loaders, octree, rendering, workers, measurements, exporters
        │
three (peer)
```

Rules:

- `src/core` must not import React, Cesium, or the viewer entry. Core imports only three,
  its own modules, and optional injected modules (GeoPackage, proj4).
- `src/viewer` owns DOM/WebGL lifecycle and viewer tools. It may import core.
- `src/react` and `src/cesium` are adapters; they may import the viewer, never the reverse.
- No entry writes `window.Potree`, `window.THREE`, or global jQuery.
- Runtime code reads resources through `runtime.resourcePath` / `runtime.scriptPath`, not
  repository-relative paths.

## Ownership

| Resource | Owner | Released by |
| --- | --- | --- |
| WebGL context, renderer, canvas | `Viewer` | `Viewer.destroy()` |
| ResizeObserver, window/document listeners | `Viewer` | `Viewer.destroy()` |
| Animation loop | `Viewer` | `renderer.setAnimationLoop(null)` in `destroy()` |
| `THREE.Scene` and scene objects | Caller of `Viewer`, or React adapter | `Viewer.destroy()` stops traversal; explicit `Scene` disposal removes objects |
| `PointCloudOctree` | `Viewer`/consumer | `PointCloudOctree.dispose()` (terminal `destroy()`) |
| Geometry node buffers and GPU attributes | `PointCloudOctreeGeometryNode` | `dispose()` (eviction) or `destroy()` (terminal) |
| Visibility transform cache | module `WeakMap` | Weak key + `forgetPointcloud()` on dispose |
| Global LRU | `runtime.lru` (process singleton) | `PointCloudOctree.dispose()` removes every reachable node |
| Worker pool | `runtime.workerPool` (process singleton) | `forgetWorker` / `terminateAll`; workers are reused |
| Profile window | `ProfileWindow` instance | `destroy()`; React panel destroys the controller it owns |
| React Viewer | `usePotree` | hook cleanup / unmount |
| Tool insertion listeners | tool (`Measure`, `Profile`, `Volume`, `Annotation`) | normal `drop`, `cancel_insertions`, or unmount |

Shared singletons (`runtime.lru`, `runtime.workerPool`) are deliberately process-wide.
Point clouds and workers must be unregistered from them on teardown; they must never keep
a removed point cloud or worker alive.

## Rendering path

`Viewer.loop()` calls `updatePointClouds()`:

1. per-cloud profile requests with a 5 ms time slice;
2. `updateVisibility()` — camera-dirty cache, octree priority queue, frustum test,
   point budget, clipping, GPU upload budget;
3. per-cloud matrix/material/visible-bounds update;
4. `runtime.lru.freeMemory()` eviction;
5. render passes (EDL, point clouds, tools).

`updateVisibility()` caches the last result by camera matrices, point budget, point-cloud
count, dirty flag, and pending loads. The child array used while walking the octree is
caller-owned (`getChildren(target)`) so the hot path does not allocate one array per node.

## Data path

Loaders resolve metadata/hierarchy and create `PointCloudOctreeGeometry`. Node binaries are
decoded by workers registered in `runtime.ts`; EPT/COPC/LAS/LAZ each select a logical
worker. Decoded attributes are transferred as ArrayBuffers/typed arrays. GPU upload is
limited by `runtime.uploadBudgetMs`; node loads by `runtime.maxNodesLoading`; memory by
`runtime.pointLoadLimit` through the LRU.

## Viewer tools

Tools live in core (`src/core/tools`) and own their input listeners and insertion state.
The React toolbar only starts tools, tracks the active insertion, and performs cleanup on
cancel. It does not mutate materials or scene arrays directly. Toolbar state and drawer
state live in `PotreeStore`; the UI reads viewer state through the store.

## Package boundaries

- `dist/core.js` — headless engine (no DOM access at import time).
- `dist/potree.js` — viewer engine.
- `dist/react.js` — React adapter/components.
- `dist/cesium.js` — Cesium integration.
- `dist/potree.css` — styles scoped to `.potree_container`.

The published tarball is ESM-only (`"type": "module"`) and declares `types` next
to every JS entry. `files` whitelists the build output, declarations, CSS,
workers/WASM assets and `resources/`; tests, examples, source maps, sample
models/shapefiles and the Cesium test cache are not published. Runtime assets
resolve through `runtime.resourcePath` (default `./resources`), which consumers
can override to a CDN or subpath base.

React, Cesium, GeoPackage and proj4 are optional peers. Importing core must not pull the
React or Cesium bundles.

## Known architectural limits

- The LRU and worker pool are process singletons; multiple viewers share them by design.
- Potree renders point clouds with raw GL in `PotreeRenderer`; three.js `renderer.info`
  does not report those draw calls.
- The legacy `Viewer.loadGUI()` path still builds vanilla toolbar/sidebar DOM for
  non-React consumers. It is compatibility code, not used by the React adapter.
