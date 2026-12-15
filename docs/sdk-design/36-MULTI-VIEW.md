# 36 — Multi-View and Multi-Engine Rendering

Status: design only. Baseline `c066786d`. Depends on `33-MAP-ADAPTER-ARCHITECTURE.md` and the
the `SpatialFrame` contract of `31-GEOSPATIAL-CORE.md` and the camera poses of
`32-CAMERA-SYNCHRONIZATION.md`.

One scene, N views. A view is a camera plus a viewport plus (optionally) a map adapter. Scene
data — point clouds, materials, annotations, selections, measurements — is owned once. Cameras,
viewports, input focus and adapter surfaces are per view.

The current engine has one `Viewer`, one `Scene`, one canvas and one camera pair
(`scene.cameraP`/`cameraO`) — `src/viewer/viewer.ts:540-570`, `src/core/navigation/CesiumControls.ts:499-534`.
Multi-view is a deliberate split of that object, not N `Viewer` instances: N viewers would
duplicate the scene graph, the octree traversal and every GPU upload.

## 1. Object model

```text
MultiViewRuntime
  ├─ Scene                    shared: point clouds, LOD budget, tools registry, selection
  │    └─ SharedResourceCache shared per RenderGroup: geometry, textures, materials
  ├─ CameraBroker            shared: camera links, sync transactions
  ├─ Viewport 0              camera, rect, dpr, adapter?, input lease, render target
  ├─ Viewport 1              ...
  └─ RenderGroup 0..N        one WebGL context + renderer per group
```

| Object | Owned by | Per view? | Notes |
|---|---|---|---|
| Point cloud octree/data (CPU) | Scene | no | loaded/streamed once |
| Geometry/texture/material (GPU) | RenderGroup cache | no within a group; duplicated across groups | refcounted |
| Camera (`position`, `target`, `up`, `fov`, projection, ortho height) | Viewport | yes | never stored on `Scene.view` any more |
| Canvas/viewport rect, DPR | Viewport | yes | |
| Map adapter (globe/map) | Viewport | yes | each adapter instance renders its own surface |
| Tool instances | Scene registry | per view or shared, declared by the tool | see §4 |
| Selection, measurement objects | Scene | no | geometry in world space, display per view |
| Input lease | Viewport | yes | see `33 §6` |
| Frame clock | RenderGroup | one per group | see `33 §7` |

A **RenderGroup** is the unit that shares GPU memory. In the common case a group is one
`WebGLRenderer` + one canvas + one adapter. Two Potree-only views that can be drawn into the same
canvas (side-by-side or inset rects) share a group and therefore upload each point-cloud node
once. Two views backed by different map engines cannot share a GL context; they are different
groups.

### 1.1 The no-duplicate-upload rule

- Within a group: a node/mesh/texture is uploaded at most once. Access is through a
  refcounted handle: `acquire(resourceKey) → handle`, `handle.release()`. `resourceKey`
  includes renderer id, geometry id, attribute layout and color mode; a material variant is a
  separate entry.
- Across groups: duplication is allowed only when the product explicitly shows the same cloud
  in two different engines. It is accounted for in the memory budget and surfaced in dev as
  `multi-view: duplicated GPU resource <key> across groups`. Silent duplication is a bug.
- CPU-side octree nodes, decoded attributes and the visibility/LOD budget are always shared.

```ts
interface ViewHandle {
  readonly id: string;
  readonly groupId: string;
  readonly canvas: HTMLCanvasElement;
  setCamera(pose: ScenePose): void;
  getCamera(): ScenePose;
  setRect(rect: { x: number; y: number; width: number; height: number }): void;
  setAdapter(adapter: MapAdapter | null): Promise<void>;
  destroy(): void;
}

interface MultiViewRuntime {
  readonly scene: Scene;                    // shared data, no camera
  createView(options: ViewOptions): ViewHandle;
  destroyView(id: string): void;
  readonly cameraBroker: CameraBroker;
}
```

Canonical layouts built from the same primitives:

| Layout | Views | Camera link | Groups | Notes |
|---|---|---|---|---|
| Split inspection | 2 Potree views, side by side | `shared` or `independent` | 1 (one canvas, two scissor rects) | one upload, two draws |
| Perspective + orthographic | 2 Potree views | `mirrored` with `perspective-to-ortho` | 1 | same pivot/orientation; different projection |
| Map + inspection | 1 adapter view + 1 Potree view | `independent` (optionally mirrored following map center) | 2 | browser composites the two surfaces |
| Secondary map | 1 adapter view only | `independent` | 1 | map-only view; no cloud canvas |
| Multi-engine | 2 adapter views (e.g. Cesium + MapLibre) | `independent` | 2 | no shared GL; each engine owns its own surface |

## 2. Cameras: shared, mirrored, independent

```ts
export type CameraLink =
  | { mode: 'shared' }                                     // literally one camera object
  | { mode: 'mirrored'; offset?: Vec3; projection?: 'same' | 'perspective-to-ortho' }
  | { mode: 'independent' };
```

| Mode | Behavior | Use |
|---|---|---|
| `shared` | One `ScenePose` object; any view's camera edit updates all linked views | split view of the same inspection (left/right, before/after) |
| `mirrored` | Views keep the same pivot/orientation; translation offset and/or projection class differ | perspective + orthographic pair, detail inset, second screen |
| `independent` | Each view has its own pose | overview map vs inspection view, two sites |

Rules:

1. Camera writes go through `CameraBroker.apply(viewId, pose, reason)`. While a link
   propagates, the broker sets `syncing = true`; linked views must not write back in the same
   frame. One gesture produces one writer, not a feedback loop. The Cesium handoff already
   demonstrates why this matters: a Potree fit in Cesium mode must win and Cesium must not undo
   it on the next frame (`docs/functional-audit/agents/camera-cesium-completion.md`, N09;
   `CesiumControls.update` early-returns during a Potree fly-to,
   `src/core/navigation/CesiumControls.ts:470-479`).
2. `shared` mode does not mean "copy on change". It is one object; per-view `getCamera()` may
   return a scratch view, but there is one authoritative pose.
3. Perspective + orthographic pairs share pivot, view direction and up; they differ in
   projection and width. The existing engine already keeps two cameras
   (`scene.cameraP`/`cameraO`) driven from one `View` (`CesiumControls.ts:499-534`); preserve
   that invariant for a mirrored pair.
4. Input on a linked view is filtered through the broker: a drag updates the authoritative pose
   once per frame, after input handling, before rendering. Tools that produce a pose (fit,
   preset, fly-to) call `apply` with a new transaction and cancel the previous flight.
5. Changing a link mode is a scene-level operation: break links first, then apply the new mode;
   never leave half the views on the old pose.

## 3. Rendering and resource sharing

### 3.1 Potree-only views, same group

One `WebGLRenderer`, one canvas, N view rects. Per frame:

1. `scene.update(delta)` once — streaming, LOD visibility, animations, tool updates.
2. For each visible view: set `renderer.setViewport/setScissor(rect × dpr)`, set the view's
   camera, render the scene, clear only that rect.
3. Draw calls and uploads are per node, not per view; a node visible in several views is still
   uploaded once and drawn per view (two draws, one upload). This is the composable case the
   performance rule asks for: no full re-render of all views per view.

Per-view LOD traversal is inherent when frusta differ: node visibility and screen-space error
depend on that view's camera. The traversal is cheap relative to upload/draw and is shared via
one traversal queue; do not cache visibility across views.

### 3.2 Adapter views

Each adapter renders its own globe/map surface. The Potree canvas sits above it (or below, for a
map where the cloud is underground) as a sibling DOM layer (`33 §2`). The browser composites
them; the adapter never re-renders the cloud, and the cloud renderer never draws the map.

- Potree canvas for an adapter view = one view in its own RenderGroup (its own GL context),
  because it must be composited with a different engine's canvas. If the same cloud is also in
  a Potree-only split view, that is cross-group duplication and must be reported/accounted.
- A view may be map-only (`adapter.mount` without point clouds) or cloud-only. Both are valid;
  neither creates an empty render target.

### 3.3 Render targets

Render targets are per view (size, DPR and projection differ) and are **not** shared. A view
that is not visible (`display:none`, zero area, scrolled out) allocates none and requests no
frames. A pick buffer, if any, is per view and sized to the view rect; it is not a full-window
buffer.

## 4. Tools, selection and measurements

A tool runs in the context of a view:

```ts
interface ViewToolContext {
  readonly viewId: string;
  readonly camera: ScenePose;
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly dpr: number;
  /** CSS client coords → scene ray in this view's camera. */
  ray(clientX: number, clientY: number): Ray;
  /** Scene point → CSS client coords; `visible:false` when behind the camera/outside. */
  project(point: Vec3): { x: number; y: number; visible: boolean };
  requestRender(reason: RenderReason): void;
}
```

| Concern | Binding |
|---|---|
| Tool activation | per view (`ToolContext.viewId`); the toolbar reflects the focused view |
| Multi-view tool (e.g. a profile that spans two views) | opt-in `multiView: true`; receives one context per view; must not assume the pointer stays in one rect |
| Selection | shared `SceneSelection` (object ids), hit test done per view |
| Measurement geometry | world-space object in the shared scene; visible in every view that contains it |
| Measurement labels/drafts | anchored to the creating view; other views project them or hide them |
| Editing a measurement | only in the view that owns the edit session; other views see the committed geometry |
| Picking | uses the owning view's camera and rect, never the window size |

### 4.1 Picking in the correct view

```ts
function toRenderTarget(view: ViewHandle, clientX: number, clientY: number) {
  const rect = view.canvas.getBoundingClientRect();      // CSS px
  const x = (clientX - rect.left) * view.dpr;            // framebuffer px
  const y = (clientY - rect.top) * view.dpr;             // top-left origin
  return { x, y };
}
```

- A pick ray is built from the view's camera and the view-relative NDC, not from
  `window.innerWidth/Height` or a single shared canvas size.
- Orthographic and perspective views both produce rays; the near-plane origin differs
  (`camera-cesium-completion.md`, N07). The pick code must not assume a shared perspective
  origin.
- After a pick, convert the hit to the canonical scene frame before storing it in the shared
  selection/measurement. A per-view local coordinate that leaks into shared state is a bug.
- Depth/picking with an adapter surface: if the adapter occludes the cloud, pick the adapter's
  object first (adapter `project`/pick event) and only then the cloud, using the same view rect.

## 5. Interaction and focus

1. **Focused view**: the view that last received `pointerdown` or `focus`. Keyboard shortcuts
   and tool commands route to it. A visible focus ring is required (accessibility).
2. **Pointer capture**: an active drag stays with the view that started it even when the pointer
   leaves that view's rect. Coordinates are clamped/reported relative to the originating view;
   do not retarget the drag to the view under the pointer.
3. **Cross-view move without a drag**: hover highlighting updates in the view under the pointer
   only. No tool action starts in a non-focused view unless the pointer-down lands there.
4. **Tool while the pointer moves to another view**: the tool keeps its lease until
   `pointerup`/`pointercancel`; the other view does not acquire input mid-gesture (`33 §6.2`).
5. **View removed mid-gesture**: the tool receives `release('view-unmounted')`, aborts and drops
   its draft; the lease stack is unwound.
6. **Adapter input vs tool input**: per view. A tool in view A must not disable navigation in
   view B. The current global `pointerEvents`/`enableInputs` flip is per adapter instance
   (`CesiumControls.ts:391-410`); keep it per view.
7. **Keyboard**: one key handler per runtime, routed to the focused view; do not register one
   per view (duplicate handling and `Escape` races).

## 6. Resize and DPR

| Event | Action |
|---|---|
| Container resize | `ResizeObserver` per view → update rect, camera aspect, adapter `resize()` (Cesium `viewer.resize()`, MapLibre `map.resize()`, OL `map.updateSize()`), request a frame |
| DPR change | `matchMedia('(resolution: …dppx)')` listener or a resize/`devicePixelRatio` check; recreate/`setPixelRatio` and resize targets; never share a target across DPRs |
| Visibility change | hidden view: stop its frame requests, release its ephemeral targets; visible again: resize + one frame |
| Zero-area view | treat as hidden; no render, no pick, no LOD traversal |

Rules:

- `renderer.setPixelRatio(min(devicePixelRatio, cap))`; cap is a quality setting (default 2) to
  bound fill cost. All viewport/scissor math uses the effective pixel ratio, not raw DPR.
- Canvas CSS size ≠ drawing buffer size. Picks convert CSS → framebuffer with the same ratio.
- Adapter resize is explicit; do not let a map engine observe the window directly and resize a
  view it does not own.
- Resize must not recreate the adapter or the viewer (`35 §7` source-swap test).

## 7. Lifecycle and refcounting

```text
createView(options)
  ├─ resolve RenderGroup (reuse if same engine/context fits)
  ├─ create/resize canvas + render target
  ├─ camera: clone or link per CameraLink
  └─ optional adapter.mount(container, { frame, projection })

destroyView(id)
  ├─ cancel flight, release input lease, abort tools bound to the view
  ├─ adapter.unmount(); destroy adapter only if it owns the view surface
  ├─ release every resource handle acquired for this view
  ├─ delete render target
  └─ if group has no views: renderer.dispose(), adapter.destroy(), cache.clear()
```

- `Scene.destroy()` runs after the last view is destroyed; it disposes point clouds, workers and
  the scene resource cache. It must not run while any view still renders.
- A resource is disposed when its refcount reaches zero, not when a layer is hidden.
- Removing a view must not cancel a fly-to in another view; `CameraBroker` cancels only flights
  owned by the removed view or by a shared camera being torn down.
- Repeated `createView`/`destroyView` must be leak-free: no timers, listeners, `ResizeObserver`s,
  image bitmaps, textures, framebuffers, or adapter DOM nodes remain.
- Existing single-view `Viewer.destroy()` behavior (`src/viewer/viewer.ts:1836-1900`) is the
  minimum bar: cancel animation, cancel insertions/drag, remove input listeners, stop the
  animation loop, disconnect resize observer, remove canvas/window listeners, destroy controls
  and adapter, dispose scene. Multi-view adds the refcount layer, it does not relax these.

## 8. Performance constraints and budget

The rule "no full re-render per view if composable" is enforced as:

1. **Update once per group per frame.** Streaming, LOD budget accounting, animations and tool
   updates run once. Only drawing is per view.
2. **Composable groups share the frame.** N Potree views in one group must render as N scissored
   passes inside one animation frame, not N full-canvas frames.
3. **Independent engines composite in the browser.** Cesium/MapLibre/OL each draw their own
   surface; they are not re-rendered by the cloud engine.
4. **Demand rendering.** A static view does not animate (`33 §7`). A multi-view scene with one
   animating view requests frames only for the group(s) containing that view; a Cesium view with
   `requestRenderMode` stays idle while only the Potree view moves.

Default budget (desktop, 1920×1080 class, integrated GPU):

| Item | Budget |
|---|---|
| Views per scene | 4 recommended, 8 hard cap; beyond 8 require an explicit product decision |
| Scene update (streaming + LOD bookkeeping) | ≤ 2 ms/frame total |
| Potree draw per view | ≤ 6 ms at 2 views; ≤ 4 ms at 4 views |
| Adapter draw per map view | engine-owned; do not add a full-cloud pass |
| GPU memory | shared cache accounted once per group; cross-group duplicate entries reported |
| Render targets | per visible view only; released when hidden |
| Idle CPU | 0 frames when all views are static and demand mode is on |

Instrumentation (dev builds): per-view draw time, group upload count, cross-group duplicate
count, active views, request-render reason histogram, dropped/queued frame count. Budgets are
measured, not assumed; a view that exceeds its budget degrades LOD quality for that view before
it degrades frame rate for the others.

## 9. Acceptance tests

Browser fixture (Playwright) unless marked unit:

| Test | Assertion |
|---|---|
| Two Potree views, one group | one WebGL context; each node uploaded once (instrumented upload counter); both views draw; one `scene.update` per frame |
| Perspective + ortho mirrored pair | same pivot/direction/up; different projection matrices; picking in each view returns the same world point within tolerance; ortho ray origins differ |
| Shared camera | drag in view A moves view B by the same pose; no oscillation over 60 frames |
| Independent camera | moving A leaves B unchanged |
| Cross-view drag | drag started in A and released over B applies to A; B gets no camera/tool event |
| Adapter + cloud view | Cesium camera drives the cloud; pointer flip affects only that view; second Potree view keeps its own input |
| View removed mid-drag | tool cancelled, lease unwound, no listener/`ResizeObserver` remains |
| Resize/DPR | resize each view independently; aspect updates; pick coordinates still correct; adapter resized once |
| Lifecycle leak | 100 create/destroy cycles: stable GPU object count, no active rAF/timers after the last destroy |
| Demand rendering | fully static scene → zero frames over 2 s; one animation in view A → frames only in A's group |

Reuse the existing camera acceptance semantics from
`docs/functional-audit/agents/camera-cesium-completion.md` (fit corners in frustum, ray
intersection with the pivot, projection matrix difference) so multi-view does not re-open
questions already answered by the single-view handoff.

## 10. Consequences for the current code

- `Scene.view` and `Scene.cameraP/cameraO` become a per-view `CameraState`; the scene keeps data
  only. This is a breaking internal change and must be sequenced with `32-CAMERA-SYNCHRONIZATION.md`.
- `Viewer.render()` currently renders one canvas; it becomes
  `RenderGroup.render(views)` with scissor/viewport management. `Viewer.destroy()` keeps its
  semantics per view, with group teardown when the last view leaves.
- `CesiumControls`/`setCesiumViewer` become per-view adapter state; the single-view API remains
  a wrapper with one view (`33 §10`).
- Input handling (`InputHandler`, tools' canvas listeners) must receive the view context instead
  of a global canvas. Any tool using `window` dimensions for picking is out of contract.
