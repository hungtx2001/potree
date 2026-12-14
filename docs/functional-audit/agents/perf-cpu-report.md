# CPU render-loop audit (report only)

Audited ref at `refactor/npm-package` HEAD `24ebc913`. No source, test, docs or
package file was modified by this audit. All numbers below come from a clean
worktree of that commit (`/tmp/potree-audit-head`, built dist hashes
`viewer-ChHGCyah.js` / `index-CBoSzjLj.js`, identical to the baseline dist), not
from the uncommitted WIP present in `/home/ubuntu/dev/potree` while this ran.

## Method

- Harness: `http://127.0.0.1:4174/benchmark.html?timings=1&duration=14000&warmup=1500&settle=2500&motion=<orbit|static>&budget=1000000`,
  viewport **320x200**, Chromium ANGLE/SwiftShader (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`).
- Frame CPU from `runtime.measureTimings` (`update`, `render`, `render.renderNodes`, `loop`), captured for every frame (`performance.measure` wrapper installed before page scripts), split by `__benchmark.stage`; only the `frames` stage is quoted.
- CPU profile: CDP `Profiler`, 100 us interval, steady-state window 2.5 s after `stage === 'frames'`, 5 s long; entries `<100 us` dominate, idle excluded, `(program)` GL time excluded (SwiftShader blocks there).
- Allocations: CDP `HeapProfiler.startSampling` (8 KiB), same 5 s window, attributed to the nearest in-repo stack frame via the dist source maps.
- Clip run: same orbit config with `clip=1` (one clip volume).
- Caveats: the other agent's concurrent builds/GPU load made run-to-run GPU time vary (GPU median 11.0 vs 21.8 ms in two orbit runs). CPU mark medians were stable; allocation bytes are quoted as MB per 5 s window and approximate per-frame values. `runtime.measureTimings` itself costs: `mark` 7.5–9.5 %, `measure` 2.4 %, plus the capture wrapper (`getEntriesByName` ~1 %) of profiled JS busy time. Real viewer CPU is lower than the instrumented marks.

## Observed frame CPU (frames stage only; ms)

| run | frames | loop med/p95 | update med/p95 | render med/p95 | renderNodes med/p95 | GPU med/p95 |
|---|---|---|---|---|---|---|
| orbit, run A | 769 | 1.5 / 4.3 | 0.4 / 1.5 | 0.8 / 3.4 | 0.2 / 1.8 | 11.0 / 21.8 |
| orbit, run B (contended) | 540 | 1.4 / 6.5 | 0.5 / 1.3 | 0.8 / 5.2 | 0.2 / 2.9 | 21.8 / 37.1 |
| static | 737 | 1.2 / 3.6 | 0.3 / 1.0 | 0.7 / 2.8 | 0.2 / 1.7 | 14.5 / 25.9 |
| orbit + clip=1 | 675 | 1.7 / 5.4 | 0.4 / 1.5 | 1.0 / 4.4 | 0.2 / 2.6 | 15.8 / 29.1 |

Viewer CPU is **not the frame limiter at this viewport**: loop CPU is 1.2–1.7 ms
median against a 14–26 ms GPU/frame. The measured cost is therefore ranked by
avoidable allocations/JS time, not by FPS: removing it matters for GC tails and
for scenes where CPU submission or point counts dominate.

Allocation measured in the same window: **19.1–23.0 MB per 5 s**
(~3.8–4.6 MB/s; ≈72–109 KB/frame depending on achieved frame rate). JS busy was
508–715 ms per 5.1 s window (idle 86–90 %); GC 1.4–3.0 % of JS busy.

## Ranked findings

`%` of JS busy is from CDP self time; `alloc %` is share of sampled allocated
bytes. Both are for the steady-state window. Stack attribution: a call frame
includes allocations made by its callees.

| # | Location (HEAD) | Repeated per frame | Why avoidable | Measured evidence | Expected effect |
|---|---|---|---|---|---|
| 1 | `src/core/rendering/PotreeRenderer.ts:1222-1250` (`renderOctree`), `:152-166` (`linkProgram`) | Rebuilds defines array/strings, regex-replaces both GLSL sources, then `shader.update(vs, fs)`; `linkProgram` builds cache key `` `${vsSource}, ${fsSource}` `` (29,495 B of GLSL + defines) and does `Map.get`, plus `gl.useProgram(null)` and fresh location/uniform objects | Shader defines change only when clip counts / crop / attribute capabilities / snapshot settings change; sources are otherwise identical. `material.needsUpdate` is written (`:1250`) but the update block is unconditional | 35.2–38.9 % of sampled allocations (6.9–8.5 MB/5 s ≈ 31 KB/frame); `linkProgram` self 2.2 % busy; `Map.get` alone is 38.6 % of allocation bytes | Removes ~31 KB/frame of ~72–109 KB/frame and ~2 % of JS CPU; removes a 27 KB string copy + regex per frame. Largest single allocation source found |
| 2 | `src/core/rendering/Potree_update_visibility.ts:144-190` (`updateVisibility`) and `:82-126` (`updateVisibilityStructures`) | Per dirty camera frame: `new Map(pointclouds.map(...))`, three arrays, `new Frustum`, two `new Matrix4`, `world.clone().invert()`, `new Vector3`, resets `pointcloud.visibleNodes/visibleGeometry = []`; priority-queue element objects per node | Camera moves on every orbit frame, so the dirty cache never hits; all structures could be module-scope scratch objects and arrays reused in place. Static motion shows the cache path works (update 0.3 vs 0.4 ms median) | `updateVisibility` 1.9–8.3 % + `updateVisibilityStructures` 4.0 % of allocations (0.4–1.6 + 0.8 MB/5 s); `updateVisibility` self 15.3–15.4 ms (≈2.3 % busy), structures 2–3 ms | Removes ~6–12 % of allocations and ~4 % of JS CPU in moving-camera frames; no effect on static frames |
| 3 | `src/core/rendering/Potree_update_visibility.ts:72-74` via `src/core/octree/PointCloudOctree.ts:483-500`, `:327-352` | `pointcloud.updateMatrixWorld(true)` forces a full child matrix recompute every frame; `updateVisibleBounds()` allocates a leaf array plus two `Vector3`s and re-expands bounds | Force is only needed when a cloud transform changed; visible bounds only change when the visible set changes | Three's `updateMatrixWorld` self 2.6–5.2 % busy and 3.5–4.3 % of allocations (0.7–0.95 MB/5 s); `updateVisibleBounds` small but allocates per frame | ~4 % of allocations and up to ~5 % of JS CPU; also removes repeated matrix multiplies |
| 4 | `src/core/rendering/PotreeRenderer.ts:798-800,815` (`renderNodes`) | `new THREE.Matrix4()`, `new Float32Array(16)` per call; `node.sceneNode.updateMatrixWorld(true)` per visible node; per-node uniform lookups | Two scratch objects can be class fields (the class already has `_nodeWorldView`/`_nodeMatrixHolder` for other passes); node matrices are recomputed although the cloud transform did not change | `renderNodes` self 1.4–2.0 % busy; 4.8–4.9 % of allocations (0.94 MB/5 s); marker 0.2 ms median / 1.8–2.9 ms p95 | ~5 % of allocations, ~0.04 ms/frame JS; reduces render p95 tail |
| 5 | `src/core/rendering/PotreeRenderer.ts:1162` (`renderOctree`) | `proj.clone().invert()` every frame (`uProjInv`), even though projection changes only on resize; when `pointSizeType` is adaptive it also calls `computeVisibilityTextureData` (`PointCloudOctree.ts:368`) which allocates `Uint8Array`, sorted copy, Maps per frame | Cache the inverse against a projection-matrix version; visibility texture data only changes when the visible node set changes | `renderOctree` self 2.4–2.5 % busy, 4.0–4.7 % of allocations (0.78–1.03 MB/5 s); `invert` itself 0.9–1.2 % busy | Removes one matrix clone+invert per frame and, in adaptive-size mode, the texture-data rebuild; ~4 % of allocations |
| 6 | `src/core/tools/MeasuringTool.ts:150,452`; `ProfileTool.ts:67,258`; `ScreenBoxSelectTool.ts:64,175`; `VolumeTool.ts:47,188` | All four tools subscribe unconditionally to `render.pass.perspective_overlay` / `render.pass.scene` and call `renderer.render(this.scene, camera)` every frame, including empty or hidden scenes | A scene with no visible drawable needs no render pass; gate the listener/render on tool visibility or `scene.children.length` | Each tool render pass is 1.2–1.5 % of allocations (≈1 KB/frame each; ~5 % combined); object/state churn is visible in `_Object3D` (1.8 %), `compose`/`decompose` allocations and renderer state calls | ~5 KB/frame plus per-pass three-matrix/state work; measurable as fewer `renderer.render` calls per frame |
| 7 | `src/viewer/viewer.ts:2451` → `src/core/materials/PointCloudMaterial.ts:525-560` | `material.classification = …; material.recomputeClassification()` every frame: 256-iteration loop, allocates `black` array and a `component` closure, rewrites the classification texture data | Classifications only change through the explicit setter/visibility APIs | 2.6 % of allocations (0.5 MB/5 s); self 0.9–1.1 % busy (7.8 ms/5 s) | Removes 256 iterations + ~2 KB/frame; ~1 % JS CPU. A version counter already exists in the WIP tree but not in HEAD |
| 8 | `src/core/tools/Compass.ts:16-30` | Listener on `update` runs even when `visible === false`: clones view direction, `getWorldPosition(new Vector3)`, clone/add, computes azimuth, writes `dom.style.transform` string | Compass is hidden by default; nothing consumes the result | 1.3–1.4 % of allocations (0.26–0.3 MB/5 s); self 0.7–1.2 % busy (5–7.8 ms/5 s); `View.get direction` 0.8–1.2 KB/frame | Early return costs one boolean test; removes ~1 KB/frame and ~1 % JS CPU |
| 9 | `src/viewer/viewer.ts:2595` → `Scene.ts:148` → `Utils.ts:229` | `this.getBoundingBox()` for the far plane allocates and transforms 8 `Vector3`s + a `Box3` every frame | Bounds only change when a cloud transform changes | `computeTransformedBoundingBox` 1.2–1.3 % of allocations (0.26 MB/5 s), 0.3 % busy; `getBoundingBox` 0.2 % | ~1 KB/frame; matters more with many clouds (8 vectors per cloud per frame) |
| 10 | `src/viewer/viewer.ts:2212-2240` (`updateAnnotations`) | `getSize(new Vector2())`, `new Set`, `visibleNow` array, full annotation traversal and DOM/label size math every frame even with zero annotations | Annotation work only matters when annotations exist or moved | 1.4 % of allocations (0.28 MB/5 s); inclusive CPU small (0.27 %) | ~1.3 KB/frame; cheap CPU. Gate on `annotations.children.length === 0` |
| 11 | `src/core/rendering/StandardRenderer.ts:42-101` | `viewer.scene.volumes.filter(...)` stack array per frame; four event objects (`render.pass.begin/scene/perspective_overlay/end`) dispatched per frame | Filter result only changes when volumes are added/removed; events could be only `dispatchEvent`ed when listeners exist (EventDispatcher already checks, but object literal is allocated first) | Whole `StandardRenderer.render` subtree is 5.4–6.1 % of allocations (1.1–1.2 MB/5 s), but most comes from child renders; `dispatchEvent` self 0.36–0.4 %; `volumes.filter` itself below sampling noise | Low, not ranked above. Reuse the clip-sphere array when the volume list is unchanged |

### Checked, not supported by measurement

- **Clip assembly** (`viewer.ts:2478-2525`): allocates a boxes array,
  `filter().map()`, a cloned/inverted matrix and a world position per clip box, a
  signature array with `elements.join(',')` per box, and
  `PointCloudMaterial.setClipBoxes` allocates a new `Float32Array` every call
  (`PointCloudMaterial.ts:336`). However `clip=1` measured update 0.4 / 1.5 ms
  (identical to clip-free orbit) and render 1.0 / 4.4 ms (within run-to-run
  noise). Do not optimize without a many-boxes benchmark.
- **`renderDefault` resize/projection block** (`viewer.ts:2902-2923`): allocates a
  `Vector2` and calls `updateProjectionMatrix()` on three cameras every frame.
  `renderDefault` self is 5.0–5.7 % busy, but the projection calls are inlined
  into it and no sub-cost is measurable; only worth changing as part of a
  viewport-dirty check, verified with a resize trace.
- **`PointCloudOctree.getChildren`** (`:55`): already supports a caller-owned
  target and the visibility traversal passes `_childrenScratch`; the remaining
  sampled allocation is below 1 % and not actionable from source alone.

## How to reproduce / verify each finding

1. Build a clean worktree: `git worktree add /tmp/potree-audit-head 24ebc913`,
   symlink `node_modules`, `npm run build`.
2. `npx vite --config tests/browser/vite.config.ts --port 4174 --strictPort` in
   that worktree.
3. Load the URL above at 320x200. `timings=1` enables the marks; read
   `performance.getEntriesByType('measure')` filtered to `stage === 'frames'`.
4. For CPU/allocation attribution, attach CDP, start `Profiler` (100 us) and
   `HeapProfiler.startSampling` 2.5 s after `stage === 'frames'`, stop after 5 s,
   and join samples to source lines through `dist/*.js.map`.
5. Per finding: compare `update`/`render` med/p95 and allocation bytes/frame
   before/after the change; for #1 check `linkProgram` self time and the
   `Map.get` allocation; for #2/#3 run orbit vs static; for #8 check `Compass`
   and `View.get direction`; for #6 count `renderer.render` calls per frame.
