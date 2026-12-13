# Architecture Review — Potree2 npm package refactor

- **Branch:** `refactor/npm-package`
- **Reviewed revision:** `831d60b0` (task baseline `dc7dae30` or later)
- **Scope:** entire `src/` tree, with focused inspection of the renderer material/texture/VAO teardown, shared material ownership, visibility cache, scene/viewer teardown, and worker/request cancellation.
- **Method:** static reading of every entry point and the Core/Viewer/React/Cesium boundaries; a scripted relative-import graph over all 153 `.ts`/`.tsx` files; targeted unit tests and full `vitest` run. No commit or push was made.
- **Working tree:** 16 modified files and 3 new files authored by this review (listed at the end). The tree also received concurrent non-review edits in other files while this review ran; those were not touched here.

## 1. Architecture map

```mermaid
flowchart TB
  App[Host application]
  React["src/react\nhooks + components"]
  Cesium["src/cesium\nentry"]
  Viewer["src/viewer\nViewer, ProfileWindow, MapView,\nproject IO, PotreeStore"]
  Core["src/core\nScene, octree, loaders,\nrenderers, materials, tools, navigation"]
  Runtime["src/core/runtime\nruntime singleton, WorkerPool, LRU"]
  Workers["src/workers\nmodule workers + pure decoders"]
  Three[three.js / WebGL / DOM]

  App --> React
  App --> Cesium
  App --> Viewer
  React --> Viewer
  React --> Core
  Cesium --> Core
  Cesium --> React
  Viewer --> Core
  Core --> Runtime
  Runtime --> Workers
  Core --> Workers
  Viewer --> Three
```

| Layer | Public entry | Responsibility | Allowed dependencies |
|---|---|---|---|
| Package root | `src/index.ts` | Re-exports Core + Viewer, global runtime bindings, CSS | Core, Viewer |
| Core | `src/core/index.ts` | Headless scene graph, octree streaming, loaders, shaders, tools, navigation | runtime, workers, three |
| Viewer | `src/viewer/index.ts` | `Viewer` lifecycle/UI, `ProfileWindow`, map view, project load/save, store | Core |
| React | `src/react/index.ts` | `usePotree`, viewer/components, Cesium overlay runtime | React, Viewer, Core |
| Cesium | `src/cesium/index.ts` | `CesiumControls` + React overlay re-export | Core, React |

Key runtime objects:

- **`runtime` singleton** (`src/core/runtime/runtime.ts:60`): point budget, upload budget, loading counter, script/resource paths, debug flags.
- **`WorkerPool` singleton** (`runtime.ts:4`, `WorkerPool.ts`): logical worker names, pooled worker reuse, URL/factory overrides.
- **`LRU` singleton** (`runtime.ts:5`, `LRU.ts`): global GPU node eviction list keyed by node id.
- **Visibility cache** (`Potree_update_visibility.ts:23-43`): module-level camera/budget/point-cloud identity cache shared by all viewers.
- **Renderer instances** (`PotreeRenderer.ts:504`): one per `Viewer`, one per `ProfileWindow`; each owns `buffers`, `shaders`, `textures`, texture-owner maps.
- **World/screen passes:** `Renderer` (headless draw, `PotreeRenderer.ts`), `StandardRenderer`, `EDLRenderer`, `HQSplatRenderer`; `Viewer.getPRenderer()` selects one (`viewer.ts:2154`).

## 2. Dependency analysis

- **No runtime import cycles.** A scripted Tarjan pass over all relative imports found zero strongly connected components with more than one file. The layering direction is consistent: React → Viewer → Core → Runtime/Workers.
- **One reverse, type-only edge:** `src/core/navigation/CesiumControls.ts:22` imports `type { Viewer }` from the Viewer layer. It is erased at build time and does not create a runtime cycle, but it shows Core's Cesium math is coupled to the Viewer's public shape. The comment in `src/cesium/index.ts` correctly points math-only consumers at `potree/core`.
- **`potree/cesium` is not React-free at runtime:** it re-exports `CesiumPotreeOverlay`, which imports React (`src/react/CesiumPotreeOverlay.tsx:1`). Consumers that only use `CesiumControls` must import `potree/core`; the documented claim that "the Cesium library itself is injected" is true, but React remains a peer requirement for the `potree/cesium` entry.
- **Worker graph is isolated:** worker modules import decoders and `workerScope`; only `DecoderWorker_brotli` reaches back into `core/loader/PointAttributes` and `core/utils/brotli`. The Core main thread references workers only through `new URL(...)` factories (`runtime.ts:93-110`), so Vite emits all nine worker assets (verified in `dist/assets`).
- **Global state leaks across the module graph:** `runtime`, `workerPool`, `lru`, `visibilityDirty`, `_cachedResult`, the visibility `_childrenScratch`, and `attributeLocations` in `PotreeRenderer.ts:60` are all module singletons. Per-viewer state is limited to renderer caches, visibility result identity, and classification copies.
- **Public export shape:** `src/index.ts:18-21` re-exports `pointBudget`, `framenumber`, `numNodesLoading`, `maxNodesLoading` as copied `let` values, not live bindings to `runtime`.

## 3. Findings by severity

### High

| # | Status | Finding |
|---|---|---|
| H1 | **Fixed** | **LRU key collision across node implementations.** `LRU.items` is a `Record` keyed by `node.id` (`LRU.ts:17,30,40,88,108`), but POC (`PointCloudOctreeGeometryNode`), classic OctreeLoader (`OctreeGeometryNode`) and EPT/COPC (`PointCloudCopcGeometryNode`) each had a class-local `IDCount` starting at zero. Mixing formats made two live nodes share an LRU key. `touch()` would update the wrong item, and `freeMemory()` / `disposeDescendants()` could evict or dispose another cloud's geometry. Root cause: the LRU assumes globally unique ids while ids were only per-class. Fixed with a shared counter (`src/core/utils/NodeId.ts`), used by all three node constructors. |
| H2 | **Fixed** | **Late fetch/worker responses resurrect removed or evicted nodes and corrupt the global loading counter.** `BinaryLoader`, `OctreeLoader`, `LasLazLoader`, `EptBinaryLoader` and both EPT laszip loaders wrote `geometry`, `loaded = true`, and unconditionally decremented `runtime.numNodesLoading` after a tree had been removed. Classic and EPT nodes had no terminal `disposed` flag and no `destroy()`, so `PointCloudOctree.dispose()` could only call reloadable `dispose()`. Meanwhile `abortLoading()` set `loading = false` without releasing the loading slot. Root cause: request cancellation was not represented as node state, and slot accounting was not tied to the `loading` flag. Fixed by adding `disposed`/`abortLoading()`/`destroy()` to classic and EPT nodes, releasing the slot exactly once, and making `failNodeLoading()` only decrement when the node was still loading. Checking `loading` alone is insufficient for reloadable nodes: an abort followed by a new `load()` sets `loading` true again, so an old callback could complete the new attempt. Each node therefore carries a monotonic `loadRequest` attempt id; hierarchy fetches and worker callbacks capture it and are ignored when `disposed || loadRequest !== captured`, and an old hierarchy rejection no longer clobbers the new `AbortController`. GPU upload was already guarded by `PointCloudOctree.toTreeNode()` (`PointCloudOctree.ts:251`), but the node and counter mutations were not. The abort→reload→old-response case is covered by `tests/core/loader-cancellation.test.ts`. |
| H3 | **Fixed** | **Cancelled React/overlay/viewer loads leaked the finished tree.** When a URL changed or a component unmounted, `usePotree` ignored the resolved load (`src/react/usePotree.ts:149-156`), `loadOverlayPointClouds` ignored the superseded result (`src/react/cesiumOverlayRuntime.ts:96-104`), and `Viewer.loadPointCloud` dropped the result if the viewer was destroyed (`viewer.ts:2529-2540`). No component owned the tree, so its materials and hierarchy were never disposed. Fixed by disposing the unowned result on the cancellation path. |
| H4 | **Fixed** | **Visibility cache replayed stale per-cloud state.** The cache hit test checks camera, budget, point-cloud count and point-cloud identity, but not per-cloud flags (`Potree_update_visibility.ts:155-168`). Toggling `pointcloud.visible` did not invalidate it, so the next pass returned the previous `visibleNodes` (and touched their LRU entries) until the camera moved. Changing `clipTask`/`clipMethod` to `SHOW_INSIDE` likewise affects which nodes are visible, but did not invalidate the cache. Fixed by calling `markVisibilityDirty()` from the `visible` setter (`PointCloudOctree.ts:216-220`) and from `Viewer.setClipTask`/`setClipMethod` (`viewer.ts:619,631`). Cross-viewer cache identity was already isolated by reference comparison (`Potree_update_visibility.ts:33-40`). |

### Medium

| # | Status | Finding |
|---|---|---|
| M1 | Open | **Global budget/LRU/worker quota couples all viewers.** `runtime.pointBudget`, `runtime.maxNodesLoading` and the `lru` singleton (`runtime.ts:4-5,60-66`) are shared. One viewer's `lru.freeMemory()` can evict another viewer's nodes; one viewer's four pending loads consume the global loading slots. Eviction is reloadable and the unique-id fix prevents corruption, but interactive memory pressure is not isolated per viewer. Recommendation: an injectable `Runtime`/owner tag, not a full rewrite. |
| M2 | Open | **`Viewer.setScene()` abandons the previous scene's clouds.** `setScene()` only detaches listeners and swaps the reference (`viewer.ts:451-499`). Old point clouds keep loading, keep worker responses, and are never removed unless the caller explicitly owns and disposes the old `Scene`. `Scene.removePointCloud(..., dispose = true)` exists (`Scene.ts:185-206`), but the Viewer never calls it on swap because `Scene` is also a public object that callers may reuse. Root cause: ownership of a caller-supplied `Scene` is undefined. Documented as a limitation; do not silently dispose caller state without an explicit API decision. |
| M3 | Open | **Secondary renderers have no terminal teardown.** `StandardRenderer` allocates a `SphereGeometry`/`MeshBasicMaterial` (`StandardRenderer.ts:15-16`) and `EDLRenderer` allocates `rtEDL`, `rtRegular`, `edlMaterial` and a shadow map (`EDLRenderer.ts:25-45`; `PointCloudSM.ts:53` disposes only its own target on resize). `Viewer.destroy()` disposes only `hqRenderer` (`viewer.ts:1438`) and then drops the references. `renderer.dispose()` + `forceContextLoss()` masks the GPU leak, but the JS/three resources are retained until GC and no `dispose` contract exists for embedders that keep a context alive. |
| M4 | Open | **`ProfileWindow` owns a second WebGL context and shares texture objects with the main viewer.** `ProfileWindow.initTHREE()` creates a second `THREE.WebGLRenderer` (`profile.ts:475,923-924`), and `copyMaterial()` aliases `gradientTexture`, `visibleNodesTexture`, `classificationTexture` and `matcapTexture` from the main material (`profile.ts:70-82`, reapplied every frame at `1219`). Texture refcounting is per `Renderer`, so this is not a cross-context double delete: each context has its own `WebGLTexture` wrapper. However the profile material's texture ownership entries remain in the profile renderer until the window is destroyed; `ProfileFakeOctree.dispose()` only disposes batch geometries (`profile.ts:163-175`). It is a documented extra-context cost, not a correctness bug in the refcount design. |
| M5 | Open | **Public package exports stale values.** `src/index.ts:18-21` exports `pointBudget`, `framenumber`, `numNodesLoading`, `maxNodesLoading` as initial copies. Imported consumers never observe runtime changes and cannot write them back to `runtime`. Either export `runtime`/accessor functions or explicitly document these as initial values. This is a public-API correctness issue for the npm package. |
| M6 | Open | **`Viewer` is declared `// @ts-nocheck`** (`viewer.ts:1`). The most stateful public class is excluded from type checking; its generated declarations degrade to `any`-heavy signatures and cannot enforce the lifecycle contracts this review just audited. |

### Low

| # | Status | Finding |
|---|---|---|
| L1 | Open | `Renderer` tracks only four material texture slots (`PotreeRenderer.ts:559-569`). Textures uploaded by the generic uniform scan (`PotreeRenderer.ts:1243-1260`), such as future snapshot textures (`uSnapshot`/`uSnapshotDepth` in the snapshot branch), land in `this.textures` without an owner entry. No current `PointCloudMaterial` uniform hits this path, so it is latent. |
| L2 | Open | `Shader.cache` (`PotreeRenderer.ts:115,164-277`) grows per define combination (clip-box/sphere/polygon counts, GPS/return defines). `releaseMaterial` correctly frees every variant on dispose (`PotreeRenderer.ts:611-648`), but long sessions that toggle many clip counts retain every compiled variant until material disposal. |
| L3 | Open | `Scene.initialize()` creates the gradient background texture/material (`Scene.ts:466-470`), and `Scene` has no `dispose()`. `Viewer.destroy()` only removes point clouds and annotations (`viewer.ts:1441-1448`). The context-loss path releases GL memory; the JS objects await GC. |
| L4 | Open | `forgetPointcloud()` clears the global visibility cache for every viewer (`Potree_update_visibility.ts:14-20`), and `visibilityDirty` is global. Correctness is preserved, but one cloud's disposal forces a recompute in unrelated viewers. |
| L5 | Open | `runtime.numNodesLoading` is a global counter with `maxNodesLoading = 4` (`runtime.ts:64-65`). A loader that never settles still stalls all viewers. The exactly-once accounting fix makes the counter trustworthy; per-runtime isolation is the remaining structural fix. |
| L6 | Open | `HQSplatRenderer` shares `visibleNodesTexture` by assignment (`HQSplatRenderer.ts:177,220`) and shares the classification LUT's backing `image.data` (`HQSplatRenderer.ts:184-187,227-230`) rather than the texture object. Refcounting handles the shared texture object; the shared data array is safe but keeps the source LUT alive while either material lives. |
| L7 | Open | `Viewer` constructs `new Scene(this.renderer)` (`viewer.ts:309`) while `Scene`'s constructor takes no arguments (`Scene.ts:52`). Harmless dead argument, but it signals an unfinished constructor contract. |
| L8 | Open | The shared `attributeLocations` table (`PotreeRenderer.ts:60`) is module-global. Two Renderer instances using different shader layouts would still bind the same locations. All current shaders use the same table, so this is design debt rather than a defect. |

### Audited and found sound

- **`deleteBuffer()`** (`PotreeRenderer.ts:537-550`) deletes every VBO, the VAO, clears the `vbos` map and removes the geometry key exactly once; the per-geometry dispose handler is removed after firing (`PotreeRenderer.ts:690-694`). Regression test passes.
- **`releaseMaterial()`** collects the active shader and every cached define variant, deduplicates programs/shaders/UBOs with `Set`, deletes all of them, clears the shader cache and removes the material from `shaders` (`PotreeRenderer.ts:611-648`). Repeated disposal is a no-op. Regression test passes.
- **Shared-texture refcounting** (`trackMaterialTextures` / `releaseTextureOwner`, `PotreeRenderer.ts:573-609`) keeps a texture while more than one material owns it and deletes it only on the last release. Replacement of the gradient/matcap texture is handled by diffing the previous and current slot sets. Regression test passes.
- **`HQSplatRenderer` ownership**: depth/attribute materials are per-cloud, `removePointCloud()` only disposes the removed cloud, `reset()` handles scene switches, and `dispose()` is idempotent (`HQSplatRenderer.ts:66-95`). It is called before scene cleanup in `Viewer.destroy()` (`viewer.ts:1438`). Regression test passes.
- **`PointCloudOctree.dispose()`** is idempotent, clears GPU geometry, runs scene-node teardown handlers, empties the LRU, disposes pick state and material, and calls `forgetPointcloud()` (`PointCloudOctree.ts:973-1056`). Regression tests pass.

## 4. Implemented fixes

1. **Shared node id source** — `src/core/utils/NodeId.ts` (new); constructors updated in:
   - `src/core/octree/PointCloudOctreeGeometry.ts:4,63`
   - `src/core/loader/OctreeGeometry.ts:3,57`
   - `src/core/octree/PointCloudEptGeometry.ts:7,224`
2. **Terminal node lifecycle, per-attempt identity and exact loading-slot accounting**:
   - `src/core/octree/PointCloudOctreeGeometry.ts:56-59,153-155,249-267,273-282,310-313` — `disposed`, `loadRequest`, attempt-aware hierarchy callbacks, `abortLoading` releases the slot, `destroy` marks terminal.
   - `src/core/loader/OctreeGeometry.ts:44-47,103-125,142-146` — `disposed`, `loadRequest`, `abortLoading`, `destroy`.
   - `src/core/octree/PointCloudEptGeometry.ts:209-212,270-283,290-298,326-340,342-369` — `disposed`, `loadRequest`, attempt-aware hierarchy load, stale-result disposal in `doneLoading`, `destroy`.
   - `src/core/loader/loadError.ts:10-18` — `failNodeLoading` only releases a slot it actually owns.
3. **Stale fetch/worker callback guards bound to the captured attempt id**:
   - `src/core/loader/BinaryLoader.ts:23-50,54-87`
   - `src/core/loader/OctreeLoader.ts:19-35,58-88,160-164,231-247`
   - `src/core/loader/LasLazLoader.ts:401-435,410-412,523-557`
   - `src/core/loader/ept/BinaryLoader.ts:19-23,30-31,47-68`
   - `src/core/loader/ept/LaszipLoader.ts:8-38,104-125,144-175`
4. **Cancelled load result disposal**:
   - `src/react/usePotree.ts:149-156`
   - `src/react/cesiumOverlayRuntime.ts:95-104`
   - `src/viewer/viewer.ts:2529-2540`
5. **Visibility invalidation**:
   - `src/core/octree/PointCloudOctree.ts:9,214-221` (visibility toggle)
   - `src/viewer/viewer.ts:38,614-636` (clip task/method)

New tests:

- `tests/core/loader-cancellation.test.ts` — abort releases one slot, stale failure cannot decrement twice, stale worker response cannot resurrect a destroyed node, and an abort→reload→old-response sequence cannot complete the new attempt.
- `tests/core/node-id.test.ts` — POC and classic Octree nodes never share an id.
- `tests/core/visibility.test.ts` — hiding a cloud invalidates a cached visibility result.
- `tests/react/usePotree.test.tsx` and `tests/react/cesium-overlay-runtime.test.ts` — cancelled results are disposed.

## 5. Regression evidence

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0, no diagnostics |
| `npx vitest run` | **36 files, 223 tests passed** (includes concurrent non-review tests present in the tree) |
| `npx vitest run tests/core/visibility.test.ts tests/core/loader-cancellation.test.ts tests/core/node-id.test.ts tests/core/octree-lifecycle.test.ts tests/core/renderer-resources.test.ts tests/core/hqsplat-lifecycle.test.ts tests/react/usePotree.test.tsx tests/react/cesium-overlay-runtime.test.ts` | 8 files, 39 tests passed |
| `npx vitest run tests/workers tests/core/loadpointcloud-errors.test.ts tests/core/octree-children.test.ts` | 9 files, 30 tests passed |

The jsdom `HTMLCanvasElement.prototype.getContext` warnings printed by `PointCloudMaterial` tests are pre-existing test-environment noise; they do not fail tests.

No GPU/browser test was run. The teardown changes were verified with the existing fake-GL and lifecycle tests; a real WebGL context-loss or memory-instrumentation run remains outside this review.

## 6. Remaining limitations

- Global runtime/LRU/worker-pool coupling (M1) and the global loading counter (L5) mean multiple `Viewer`s are isolated for rendering caches and visibility identity, but not for memory pressure or request scheduling.
- `Viewer.setScene()` ownership semantics are unresolved (M2). The safe behavior depends on whether the caller intends to reuse the old `Scene`; silently disposing it would be a breaking change.
- `StandardRenderer`/`EDLRenderer` and `Scene.background` resources lack explicit terminal disposal (M3, L3). Context loss currently masks the leak.
- `ProfileWindow` deliberately creates a second WebGL context and shares `Texture` objects across contexts (M4). The design is safe per context, but it doubles context count and extends texture lifetime until the profile window closes.
- Public package surface still has stale scalar exports (M5) and an unchecked `Viewer` class (M6).
- Renderer texture tracking covers the four known material slots only (L1); snapshot textures and any future texture uniform need the same owner-registration path.
- Worker cancellation now discards late results, but classic `fetch` and XHR requests are not aborted (no `AbortController` on point-buffer fetches); the network transfer still completes and is then discarded.
- `workerPool.terminateAll()` is never called per viewer because the pool is process-global; pending workers are returned/reused rather than terminated on viewer destroy.

## 7. Conclusion

The package refactor has a coherent dependency direction (React → Viewer → Core → Runtime/Workers) with no runtime import cycles. The recent renderer teardown work is sound: VAO/VBO deletion, shader-variant/UBO release, shared-texture refcounting, and HQSplat material ownership are implemented and covered by tests.

The serious defects were at the lifecycle boundaries that the renderer tests do not cover: globally colliding node ids in the shared LRU, late worker/fetch responses mutating removed nodes, abandoned point clouds from cancelled React/overlay/viewer loads, and a visibility cache that ignored per-cloud visibility and clip-mode changes. Those four classes are fixed and regression-tested. The remaining high-value work is ownership policy for `Scene` swapping and per-runtime isolation of budget, LRU and worker quota; both are architectural decisions rather than local bug fixes and were intentionally left documented rather than rewritten.

## Files changed

Modified:

- `src/core/loader/BinaryLoader.ts`
- `src/core/loader/LasLazLoader.ts`
- `src/core/loader/OctreeGeometry.ts`
- `src/core/loader/OctreeLoader.ts`
- `src/core/loader/ept/BinaryLoader.ts`
- `src/core/loader/ept/LaszipLoader.ts`
- `src/core/loader/loadError.ts`
- `src/core/octree/PointCloudEptGeometry.ts`
- `src/core/octree/PointCloudOctree.ts`
- `src/core/octree/PointCloudOctreeGeometry.ts`
- `src/react/cesiumOverlayRuntime.ts`
- `src/react/usePotree.ts`
- `src/viewer/viewer.ts`
- `tests/core/visibility.test.ts`
- `tests/react/cesium-overlay-runtime.test.ts`
- `tests/react/usePotree.test.tsx`

Added:

- `src/core/utils/NodeId.ts`
- `tests/core/loader-cancellation.test.ts`
- `tests/core/node-id.test.ts`
- `docs/acceptance/architecture-review.md` (this report)
