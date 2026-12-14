# Memory / streaming audit

Scope: `PointCloudOctree` lifecycle, `src/core/runtime/LRU.ts` and users, worker pool,
decoder buffers/transferables, `THREE.BufferGeometry`/`BufferAttribute` disposal, scene
switching, `Viewer.destroy()`, and the cycles/multi/soak benchmark paths.
Target: HEAD `24ebc913`. No production files were modified.

Verification environment: Chromium (Playwright headless shell) with ANGLE/SwiftShader,
1280x800, `--js-flags=--expose-gc --enable-precise-memory-info`. Fixtures:
`pointclouds/lion_takanawa/cloud.js` (POC 1.7, `POSITION_CARTESIAN`, `COLOR_PACKED`,
`NORMAL_SPHEREMAPPED`, 211k loaded points at budget 1M) and
`pointclouds/lion_takanawa.copc.laz` (COPC). Each scenario loaded a fresh `Viewer`.

Note on the working tree: while this audit ran, another agent modified `src/viewer/viewer.ts`,
`src/core/octree/PointCloudOctree.ts`, `src/core/rendering/PotreeRenderer.ts`,
`src/core/materials/PointCloudMaterial.ts`, and rebuilt `dist/` from that dirty tree (one
intermediate build contained an uncommitted `classificationVersion` bug). All numbers below
were taken either from the HEAD-built `dist` before that rebuild, or from a clean
`git archive HEAD` export served by Vite dev (500-cycle run). Findings cite HEAD line numbers.
The working-tree changes already address a subset of the per-frame allocations listed in F6
(`updateVisibleBounds`, `octreeSize`, per-node `updateMatrixWorld`) but were not counted as fixes
here.

## Result summary

| ID | Finding | Severity | Status |
|---|---|---|---|
| F1 | `Viewer.setScene()` never disposes the old scene; its clouds stay pinned by the global LRU, the renderer caches and the visibility cache | High | Open |
| F2 | Pooled workers keep the previous `onmessage` closure, pinning the last node tree (and LAS batch buffer) until reuse | Medium | Open |
| F3 | COPC/EPT root node eviction is a no-op: geometry loaded flag and `BufferGeometry` survive LRU removal | Medium | Open |
| F4 | Raw node `ArrayBuffer` is transferred back from the decoder only to read `byteLength` on the main thread | Low | Open |
| F5 | Point fetches/XHR are not aborted on eviction/reload; responses are discarded after download | Low–Medium | Open |
| F6 | Per-frame allocations in visibility, clip-box handling, classification and shader-uniform paths | Medium | Open (partly fixed in dirty tree) |
| F7 | Shader variant cache is unbounded per material until material dispose | Low | Open |
| F8 | EDL render targets/`PointCloudSM` have no dispose path in `Viewer.destroy()` | Low | Open |
| F9 | `Viewer.update()` overwrites the public `runtime.pointLoadLimit` every frame | Low | Open |
| F10 | `PointCloudOctree.dispose()` keeps the CPU node tree reachable from any retained cloud object | Low | Open |

The good news: the normal 500-cycle benchmark path and the soak path are clean. Heap, node
count, GPU buffer count, shader count and texture count plateau; `viewer.destroy()` leaves zero
canvases and zero LRU entries when the active scene is the disposed scene.

## F1 — scene switch leaks the old scene's point clouds (High)

Code path:
- `src/viewer/viewer.ts:594-612` — `setScene()` cancels insertions, swaps `this.scene`, dispatches
  `scene_changed`; no old-scene cleanup.
- `src/core/Scene.ts:186-208` — only explicit `removePointCloud()` / `removeAllPointClouds()`
  call `pointcloud.dispose()`.
- `src/viewer/viewer.ts:1913-1920` — `destroy()` disposes only the *current* `this.scene`.
- `src/core/rendering/PotreeRenderer.ts:543-556` — GPU buffers are deleted only from the
  `geometry` `dispose` listener installed at `:698-702`; a geometry that is never disposed never
  deletes its VBO/VAO.
- `src/core/rendering/Potree_update_visibility.ts:7-20` — `forgetPointcloud()` (the only remover
  of the visibility cache) is called from `PointCloudOctree.dispose()`.

Retention after `viewer.setScene(new Scene()); viewer.destroy()`, dropping every local reference
and forcing GC:

| Probe | Normal lifecycle: `scene.removeAllPointClouds(); viewer.destroy()` | Scene switch, no old-scene dispose, then `destroy()` |
|---|---|---|
| `lru` entries | 0 | 32 |
| geometry nodes, loaded | 0 | 36 |
| geometry nodes with a live `BufferGeometry` | 0 | 36 |
| `PointCloudOctree` instances | 0 | 1 |
| canvases left | 0 | 0 |
| retained node instances (all) | 167, all `disposed`, all geometries null | 334 (167 disposed + 167 live, 36 loaded) |
| `pRenderer.buffers` / `shaders` / `textures` | 0 / 0 / 0 | 43 / 1 / 4 |
| heap after GC | 20.08 MiB | 22.72 MiB (+2.64 MiB) |

The object-count rows and the `lru` row come from the retention probe (32 loaded at destroy);
the `pRenderer` and heap rows come from an earlier run of the same scenario that had 43 loaded
nodes, so the buffer count matches that run's LRU size rather than 32.

The 32 LRU entries and the 4 extra loaded geometries (36 = 32 + 4 worker closures, F2) are hard
references from process-global `lru` and `workerPool`; they cannot be collected once the viewer
is gone. The single `PointCloudOctree` is retained by `_cachedPointcloudRefs` in the visibility
cache because `forgetPointcloud()` never ran. `PointCloudOctreeGeometryNode` ids are designed to
be globally unique (`src/core/utils/NodeId.ts:1-12`), so these entries never collide but also
never expire.

Bounded fix (no API change to existing methods):
1. Add an additive `Scene.dispose()` that calls `removeAllPointClouds()`, disposes annotations and
   clears tool lists, and document that `setScene()` transfers ownership of the old scene.
2. At minimum, `Viewer.setScene()` should call `forgetPointcloud()` for every cloud in `oldScene`
   and `markVisibilityDirty()` immediately; that releases the cache-retained tree even if the
   consumer still owns the scene. Disposing the clouds is a behavior change for consumers that
   re-add the old scene, so keep it explicit (`oldScene.dispose()`) unless a future
   `setScene(scene, { disposeOld: true })` option is accepted.
3. Regression test: load → `setScene(new Scene())` → `viewer.destroy()` → GC → assert
   `lru.size() === 0` and `pRenderer.buffers.size === 0`.

## F2 — pooled workers pin the last node tree (Medium)

Code path:
- `src/core/runtime/WorkerPool.ts:50-65` clears `onmessage`/`onerror` only when a worker is
  checked *out* (`getWorker`); `returnWorker` (`:104-113`) pushes the worker back with the handler
  still installed.
- `src/core/loader/BinaryLoader.ts:66-100` — `worker.onmessage` closes over `node`.
- `src/core/loader/OctreeLoader.ts:82-97` — same for `node` / `pcoGeometry`.
- `src/core/loader/ept/BinaryLoader.ts:67-127` — same for EPT/COPC nodes.
- `src/core/loader/LasLazLoader.ts:437-489` — `worker.onmessage` closes over `node`,
  `pointAttributes` and the whole `lasBuffer` object (the raw batch is transferred, but the
  decoded attributes and the node tree remain); LAZ `LAZLoader.close()` (`:273-283`) also returns
  the worker with its `onmessage`/`onerror` set to null, which is the desired pattern.
- `Viewer.destroy()` never calls `WorkerPool.terminateAll()`; the only in-repo call is the
  browser assets harness (`tests/browser/assets-main.js:102`), although `WorkerPool.ts:130`
  documents `terminateAll()` as "viewer dispose / abort".

Evidence: after a *correct* destroy (`removeAllPointClouds()` then `destroy()`), GC leaves 0 LRU
entries and 0 live `BufferGeometry` objects, but 167 `PointCloudOctreeGeometryNode` instances
remain reachable (all `disposed`, all `geometry === null`, exactly one full node tree). The four
pooled `BinaryDecoderWorker`s each retain the node their last `onmessage` touched; that node's
`pcoGeometry.root` keeps the whole tree. In the F1 leak scenario the same effect accounts for
`36 = 32 LRU + 4 worker-held` geometries that still have GPU buffers.

Bounded fix: in `returnWorker()`, set `worker.onmessage = null; worker.onerror = null;` before
pushing (3 lines; `getWorker` already nulls defensively). Do not terminate the process-wide pool
from `Viewer.destroy()` — multiple viewers may share it — but document that hosts must call
`workerPool.terminateAll()` when the last viewer is gone.

## F3 — COPC/EPT root eviction does nothing (Medium)

Code path:
- `src/core/octree/PointCloudEptGeometry.ts:366-380` —
  `if (this.geometry && this.parent) { geometry.dispose(); ... handlers ... }`. The root has
  `parent === null` (`:192-244`), so `dispose()` only calls `abortLoading()`.
- `src/core/runtime/LRU.ts:147-167` — `disposeDescendants()` still calls `remove(current)`, so
  the LRU drops the entry and subtracts its points as if it were freed.
- `src/core/octree/PointCloudOctreeGeometry.ts:294-310` is the correct POC variant: no parent
  requirement.

Measured on COPC (`lion_takanawa.copc.laz`), hide the cloud, set `lru.pointLoadLimit = 0`,
`lru.freeMemory()`:

```
lru before: 3   root: {loaded:true, parent:null, hasGeometry:true, handlers:1, inLru:true}
lru after:  0   root: {loaded:true, hasGeometry:true, handlers:1, inLru:false, disposed:false}
```

The root's `BufferGeometry` and its scene-node dispose handler are never released, and the LRU
accounting is inconsistent (it no longer counts the points it still holds). Terminal
`PointCloudOctree.dispose()` does free the root via the explicit geometry block at
`src/core/octree/PointCloudOctree.ts:1089-1094`, so `Viewer.destroy()` masks the bug; the leak
only matters under point-budget eviction.

Bounded fix: drop `&& this.parent` and always run the geometry/handler teardown, but keep
`disposed` false for eviction (reloadable) — i.e. make `dispose()` identical to the POC node and
keep `destroy()` terminal. One-line guard change; existing lifecycle tests then need a COPC root
case.

## F4 — raw node buffer transferred back just for a count (Low)

- `src/workers/potree/decodePotreePoints.ts:270-282` puts the input `buffer` in the result message
  and in `transferables` (same in `decodeBinaryPoints.ts:354-365`).
- `src/core/loader/BinaryLoader.ts:154` is the only consumer:
  `const count = e.data.buffer.byteLength / pointAttributes.byteSize;`.
- Every other consumer uses the decoded `attributeBuffers` (transferred views only).

The raw buffer is zero-copy, but it keeps the full compressed/raw node payload alive on the main
thread until the message is dropped, and forces a return transfer for every node. Bounded fix:
compute `numPoints` in the decoder message (the decoders already know it) and omit `buffer` from
the message/transferables. No public API change — this message shape is internal to the loader.

## F5 — downloads are not aborted on eviction (Low–Medium)

- `src/core/loader/BinaryLoader.ts:27-45` — `fetch()` has no `AbortController`.
- `src/core/loader/OctreeLoader.ts:49-55,238-247` — point/hierarchy `fetch()` without abort; the
  hierarchy path at least uses `AbortController` in the POC loader
  (`PointCloudOctreeGeometry.ts:237-267`). `NodeLoader` has no equivalent.
- `src/core/loader/LasLazLoader.ts:530-555` and `src/core/loader/ept/BinaryLoader.ts:25-45` —
  XHR is not stored, so `abortLoading()` releases the loading slot but leaves the request running.

When `lru.freeMemory()` evicts a node mid-flight (small point budget + moving camera), the bytes
still arrive and are discarded by the `loading`/`loadRequest` guard; peak memory and network work
are paid twice on reload. Bounded fix: keep one `AbortController` (or the XHR) per node attempt,
abort it in `abortLoading()`, and leave the existing stale-response guards in place. This also
makes the "no request for an evicted node" invariant of `docs/LIFECYCLE.md` true.

## F6 — repeated per-frame CPU allocations (Medium)

Allocation sampling (`HeapProfiler.startSampling`, 1024-byte interval, minor-GC survivors
included, 5 s, 167 visible nodes, camera yaw driven every frame) sampled:

| Site | Sampled KiB |
|---|---|
| `THREE.Matrix4.multiplyMatrices` | 2,809 |
| `THREE.Object3D.updateMatrix` | 1,658 |
| `Map.get` | 999 |
| `updateVisibility` (`Potree_update_visibility.ts:103`) | 508 |
| `renderNodes` (`PotreeRenderer.ts:618`) | 250 |
| `Matrix4.invert` | 113 |
| `getChildren` (`PointCloudOctree.ts:45`) | 95 |
| `setFromProjectionMatrix` | 71 |
| `updateVisibleBounds` (`PointCloudOctree.ts:266`) | 43 |
| `hideDescendants` (`PointCloudOctree.ts:410`) | 37 |
| `recomputeClassification` (`PointCloudMaterial.ts:442`) | 33 |

Code sites, all once per visibility pass / frame:
- `src/core/rendering/Potree_update_visibility.ts:87` new `BinaryHeap`; `:106` new `Frustum`;
  `:111,117-119` four `Matrix4`/`Vector3` temporaries per cloud; `:163` new `Map`;
  `:123,359` one queue object per node/child.
- `src/core/rendering/Potree_update_visibility.ts:324` passes a scratch array, but
  `PointCloudEptGeometry.ts:257-265` ignores it and allocates a new array per node — every frame
  for EPT/COPC clouds.
- `src/core/octree/PointCloudOctree.ts:328,347-348` (HEAD) new leaf array + two `Vector3` per
  frame; `:364` `getSize(new THREE.Vector3())` per cloud per frame.
- `src/viewer/viewer.ts:2432` camera target clones; `:2428` filter array; `:2479-2509` clip-box
  array/filter/map, `matrixWorld.clone().invert()` + `getWorldPosition(new THREE.Vector3())` per
  box per frame, plus an O(clipBoxes) signature string/join over matrix elements every frame.
- `src/core/materials/PointCloudMaterial.ts:335-345` (HEAD `setClipBoxes`, called from
  `viewer.ts:2548` every frame) allocates a new `Float32Array(clipBoxes.length * 16)` even when
  nothing changed; `setClipPolygons` follows the same pattern.
- `src/core/materials/PointCloudMaterial.ts:525-569` + `src/viewer/viewer.ts:2491-2496` (HEAD):
  `recomputeClassification()` runs every frame for every cloud, allocates the `black` array and
  the `component` closure, and scans 256 entries. The dirty-tree guard compares a version and
  eliminates this.
- `src/core/rendering/PotreeRenderer.ts:566` new `Set` per frame in `trackMaterialTextures`;
  `:1222-1250` builds the `defines` array, `join`, does two `String.replace` on the full shader
  sources and calls `shader.update()` every frame; `linkProgram():166` builds the cache key by
  concatenating both complete shader sources.
- `src/core/rendering/PotreeRenderer.ts:796-818` (HEAD) allocates `worldView`/fallback `Matrix4`
  per octree/node and calls `node.sceneNode.updateMatrixWorld(true)` for every visible node every
  frame; the dirty-tree change removes the per-node matrix force and reuses scratch matrices.
- `src/core/rendering/EDLRenderer.ts:167` new `Vector2`, `:175` `filter` array, `:209` new
  `Vector3` per cloud, `:139`/`:184-189` maps/arrays per frame.
- `src/viewer/viewer.ts:2902` new `Vector2` per `renderDefault()`.
- `PointCloudOctree.computeVisibilityTextureData` (`:368-424`) allocates a `Uint8Array`, a `Map`
  and a sorted copy every pass when `PointSizeType.ADAPTIVE` or LOD is active.

Measured impact for the 211k-point fixture is GC churn, not retained growth: soak heap went
19.48 → 22.87 MiB over 20 s while the LRU held only 63–67 nodes, then returned to 19.05 MiB after
`destroy()`. The 500-cycle run's heap oscillated between 18.33 and 22.28 MiB (mean 20.50) with no
trend, so these allocations are bounded by frame rate, not by cycle count. They still matter on
large clouds / small budgets where eviction + reload multiplies them.

Bounded fixes, highest value first:
1. Reuse per-cloud scratch for `Frustum`/`Matrix4`/`Vector3` and a single reusable
   `BinaryHeap` (`content.length = 0`) inside `updateVisibility`; pass the caller-owned child
   array to the EPT/COPC `getChildren(target = [])`.
2. Recompute clip-box inverses/signature only when volume/`matrixWorld` versions change; reuse a
   single `Float32Array` in `setClipBoxes` when the count/matrices are unchanged.
3. Cache the renderer's `defines` string per material and only call `Shader.update()` when it
   changes; give `Shader` a monotonically increasing source version as the cache key instead of
   concatenating both sources every frame.
4. Keep `_previousCamera`-style state and reuse `Vector2`/`Vector3` in `EDLRenderer.render()` and
   `viewer.renderDefault()`.
5. Guard `recomputeClassification()` with a classification version (already in the dirty tree).

## F7 — shader variant cache is unbounded (Low)

`src/core/rendering/PotreeRenderer.ts:166,273-280` keeps every compiled variant in
`Shader.cache` keyed by the full vertex+fragment source; variants are released only by
`releaseMaterial()` on material dispose (`:617-655`). Attribute/point-size/clip-count switches call
`PointCloudMaterial.updateShaderSource()` (`PointCloudMaterial.ts:227-275`, invoked by
`activeAttributeName` at `:673-679`), creating a new variant. The soak harness switches
`activeAttributeName` and clipping on every sample (`tests/browser/benchmark-main.js:591-615`);
with a long soak this accumulates GL programs/shaders/uniform buffers per material. Variants are
bounded by the number of distinct defines combinations, but combinations are data-dependent
(attribute set + clip-box count + crop vertices), and nothing evicts old ones. Bounded fix: cap the
cache (e.g. keep the last 8 variants, deleting the least recent program/shaders/UBOs) or clear it
on `material.needsUpdate` transitions. No API change.

## F8 — EDL resources lack a dispose path (Low)

`src/core/rendering/EDLRenderer.ts` has no `dispose()`: `rtEDL`, `rtRegular` (each with a
`DepthTexture`) and `shadowMap` (`PointCloudSM.ts:11-28`, a 2048² float target + depth texture)
are only released when the page/context dies. `Viewer.destroy()` disposes the HQ renderer
(`viewer.ts:1901`) and then drops `edlRenderer` (`:1969`) without touching those targets.
`renderer.forceContextLoss()` frees the GL objects, so this is bounded by the browser's context
loss path rather than a permanent GPU leak; it still leaves three.js render-target objects and
their textures to GC on every viewer lifetime. Bounded fix: add `EDLRenderer.dispose()` that
disposes both targets, `shadowMap.target`, and `edlMaterial`; call it in `Viewer.destroy()` next
to `hqRenderer.dispose()` (additive method, no existing API change).

## F9 — `runtime.pointLoadLimit` is overwritten every frame (Low)

`src/viewer/viewer.ts:2430` sets `runtime.pointLoadLimit = runtime.pointBudget * 2` in every
`update()`, overriding the public setter at `src/core/runtime/runtime.ts:75-80` and
`docs/LIFECYCLE.md`'s reloadable-eviction behavior. The unit suite mutates `lru.pointLoadLimit`
directly with no viewer running. Consumers who set the documented runtime option while a viewer
animates silently lose it. Bounded fix: apply the default once when a viewer is created (or only
when the user has not set the value), and document the precedence; no API change.

## F10 — disposed clouds keep the CPU tree (Low)

`PointCloudOctree.dispose()` (`src/core/octree/PointCloudOctree.ts:1045-1131`) releases geometry,
material, pick state and LRU entries, but never nulls `pcoGeometry.root`, `pcoGeometry.nodes`,
node `children` or `parent`. `PointCloudTree.dispose()` (`src/core/octree/PointCloudTree.ts:63-66`)
nulls only `root`. If a consumer retains the disposed `PointCloudOctree` object (React state,
project snapshot), the entire hierarchy — bounding boxes, spheres, node objects — stays reachable
even though no GPU memory is held. This is normal three.js `dispose()` semantics, but the
package documents the tree as terminal ("After disposal the tree cannot be reused"), so the CPU
half could be dropped too. Bounded fix: after the teardown walk, set
`pcoGeometry.root = null; pcoGeometry.nodes = null;` and clear child records. No API change.

## Benchmark evidence

All runs below are HEAD code. `cycles` path calls `removeAllPointClouds()` per cycle, so it
exercises `PointCloudOctree.dispose()` + reload; `multi` only adds clouds to one scene.

### Soak (`?mode=soak&soakDuration=20000&soakInterval=2000`, default POC fixture)

| t (s) | heap MiB | LRU | GPU buffers | shaders | textures | visible nodes | points |
|---|---|---|---|---|---|---|---|
| 2.0 | 22.51 | 63 | 63 | 1 | 4 | 40 | 72,346 |
| 10.2 | 22.63 | 63 | 63 | 1 | 4 | 40 | 72,346 |
| 12.2 | 22.81 | 67 | 67 | 1 | 4 | 59 | 98,071 |
| 18.3 | 22.86 | 67 | 67 | 1 | 4 | 40 | 72,346 |
| after soak | 22.88 | — | — | — | — | — | — |
| after destroy | 19.05 | 0 | 0 | 0 | 0 | — | 0 canvases |

`lruItems === potreeBuffers` at every sample: one VBO/VAO per loaded node, no orphan buffers.
Heap growth (+3.4 MiB over 20 s, then flat and recovered on destroy) is young-generation churn
from F6, not retained node state.

### 50 cycles (HEAD dist, single cloud)

Heap oscillated 20.20–23.54 MiB; LRU/buffers tracked node count 13–61; `geometries` 1, `shaders` 1,
`textures` 1–4 every cycle; after destroy 19.80 MiB. No monotonic growth.

### 500 cycles (clean `git archive HEAD` served by Vite dev; `duration=100 warmup=50 settle=100 cycles=500`)

| metric | value |
|---|---|
| cycles completed | 500 |
| heap min / mean / max | 18.33 / 20.50 / 22.28 MiB |
| first / last cycle heap | 18.33 / 20.25 MiB |
| LRU range | 13–70 (tracks visible/loaded set) |
| `potreeBuffers` / `potreeShaders` / `potreeTextures` | == LRU / 1 / 4 at every cycle |
| three `geometries` / `textures` / `programs` | 1 / 1 / 1 at every cycle |
| heap after load / after destroy | 16.63 / 17.94 MiB |
| canvases after destroy | 0 |
| console/page errors | 0 |

The 18.33 → 20.25 MiB spread correlates with the number of loaded nodes (LRU 21 at cycle 0,
13–70 over the run), not with cycle index. `PointCloudOctree.dispose()` is balanced for the POC
format: every cycle's LRU removal is matched by a GPU buffer deletion, and `viewer.destroy()`
empties the LRU and renderer maps. The 167-node worker-closure residue from F2 still exists on
the page after destroy (same process-global pool), which is why the after-destroy heap is
slightly above the after-load value.

### Failure modes observed while measuring, not product defects

- A 384-cycle run was cut off when a concurrently running audit deleted its shared `/tmp` Vite
  server; the surviving cycles showed the same plateau (heap 18.4–22.3 MiB, LRU 13–40). The 500
  cycle run above is the complete replacement.
- A separate 500-cycle attempt against a `dist` rebuilt by another agent aborted after 5 cycles
  with `ReferenceError: classificationVersion is not defined` (uncommitted working-tree bug, since
  fixed). It is excluded from evidence.

## Verification limits

- No production code was changed; the only file written is this report.
- Heap numbers are `performance.memory.usedJSHeapSize` after forced GC where noted; Chromium
  quantizes/reports these coarsely (several probes read exactly 26,000,000 B), so object counts
  from CDP `Runtime.queryObjects` are treated as the authoritative retention evidence.
- Allocation figures come from CDP heap sampling and are relative, not a full allocation trace.
- The 500-cycle run uses the Vite dev transform of HEAD source, not a rebuilt `dist`; the other
  runs use the committed HEAD build. Renderer timings/FPS are SwiftShader numbers and are not
  used as evidence here.
- Multi-viewer LRU interference (two `Viewer`s in one page sharing `runtime.lru`, so one viewer's
  `freeMemory()` can evict the other's visible nodes) is visible in the code
  (`src/core/runtime/runtime.ts:5`, `Potree_update_visibility.ts:77`) but was not exercised in
  this run; it is a design risk, not a measured defect.
