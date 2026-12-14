# React / Cesium performance audit

Repo `/home/ubuntu/dev/potree`, working tree at HEAD `24ebc913` (repo is dirty: `src/viewer/viewer.ts`,
`PointCloudMaterial.ts`, `PointCloudOctree.ts`, `PotreeRenderer.ts`, `tests/browser/benchmark-main.js`
were being edited by another worker during this audit; the `viewer.ts` diff landed before `dist` was
rebuilt at 00:28, so the browser measurements below include it). No source/test/doc edits from this
audit; only this report.

## Method

- Static read of `src/react/**` (`PotreeViewer`, `FloatingToolbar`, `usePotree`, panels,
  `ProfileViewer`, `CesiumPotreeOverlay`/`cesiumOverlayRuntime`), `src/viewer/store/PotreeStore.ts`,
  `src/viewer/viewer.ts` loop, `src/core/navigation/CesiumControls.ts`, `src/core/tools/CameraAnimation.ts`.
- Live measurement with a throwaway Playwright/CDP script (`/tmp/audit*.mjs`) against
  `tests/browser/vite.config.ts` server (`127.0.0.1:4173`) and the current `dist` build:
  - React commit count via a pre-injected `__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot` counter.
  - Viewer `update`/`render`, `CesiumControls.update`, camera/event counters and store listener
    notifications instrumented on the live instance; `store.listeners` wrapped non-destructively.
- SwiftShader frames are slow (≈3–6 fps), so the numbers below are **event counts for a fixed
  window and per-frame ratios**, not a GPU fps benchmark.

## Measurements

| Scenario (page) | window | viewer.update | camera_changed | React commits | store notify/setState |
|---|---|---|---|---|---|
| `/ui.html` idle | 2.0 s | 10 | 0 | 0 | 0 / 0 |
| `/ui.html` orbit drag, 60 mouse moves | 20.8 s wall | 67 | 59 | **59** | 0 / 0 |
| `/ui.html` idle, Settings drawer open | 2.0 s | 1 | 0 | 0 | 0 / 0 |
| `/camera-cesium.html`, Cesium render loop off, idle | 2.0 s | 13 | 0 | – | 0 / 0 |
| same, `cesiumViewer.useDefaultRenderLoop = true`, idle | 2.0 s | **5** | 0 | – | 0 / 0 |
| same, Cesium camera moved every rAF | 2.0 s | 5 | 4 | – | 0 / 0 |

`CesiumControls.update` calls == `viewer.update` calls in every Cesium row (13/13, 5/5, 5/5).
`postRender` frames == 5 in the 2 s window with the Cesium loop on, i.e. both loops run at the same
cadence against the same rAF clock.

Animation hook (`new CameraAnimation(viewer)` + 6 control points, **not playing**): 10 hook calls
in 3.0 s (one per rendered frame), `updatePath` 41.7 ms total → **4.2 ms per frame** of curve/geometry
rebuild (line rebuild only; frustum projection work is additional).

`CesiumControls` events while the Cesium camera moves: 5 `update` frames → 4 `camera_changed`,
4 `move_speed_changed`, 0 `fov_changed`, 0 `store.setState`.

`setControls(orbit)` from Cesium: `inputHandler.inputListeners` 1 → 1, previous `CesiumControls`
disabled/destroyed, SSC `enableInputs` restored, viewer/input-handler Cesium refs cleared — no
duplicate listener or loop leak in that path.

## Findings

### 1. `camera_changed` re-renders the React toolbar on every navigation frame (measured 1:1)

`src/react/FloatingToolbar.tsx:66-78` puts `camera_changed` in `VIEWER_EVENTS`; every event calls
`bump` (`FloatingToolbar.tsx:566`, subscribed at `:571`), which changes `version`, and
`groups = useMemo(..., [customGroups, viewer, version])` (`:628-631`) re-runs
`buildDefaultGroups` (`:341-534`). That rebuilds ~90 action objects and ~60 inline icon JSX
elements, then React diffs all toolbar buttons. `viewer.ts` dispatches `camera_changed`
per frame while the camera moves (`viewer.ts:2699-2709`), so navigation costs one full toolbar
render per frame. Measured: 59 `camera_changed` → **59 React commits** in one drag; idle → 0.
Camera mode is already mirrored into the store (`setCameraMode`, `viewer.ts:1535`
`store.setState({ cameraMode })`), which is what the perspective/orthographic active state
(`FloatingToolbar.tsx:389-404`) reads.

Bounded fix: remove `'camera_changed'` from `VIEWER_EVENTS` and derive the camera-mode active state
from a store selector already covered by the existing `usePotreeStore` subscription, e.g.
`usePotreeStore(store, s => s.cameraMode)` and pass it into `buildDefaultGroups` (or read
`store.get('cameraMode')` as the render body already does for `activePanel`, `:691`). `controls_changed`
stays in `VIEWER_EVENTS`; no other default action depends on camera pose. Same result applies to
Cesium navigation, which also dispatches `camera_changed` per frame.

### 2. `CesiumControls.update` camera writes are immediately overwritten by `viewer.update`

`CesiumControls.update` sets `scene.cameraP`/`cameraO` position, up and orientation
(`CesiumControls.ts:514-524`), then `Viewer.update` unconditionally rewrites both cameras from
`scene.view` (`viewer.ts:2677-2687`: position copy, `rotation.order = 'ZXY'`, rotation x/z).
Per frame this computes, and discards: 2 × `lookAt` (quaternion + matrix basis), the `upDir`
normalize (`CesiumControls.ts:510-512`, the only place Cesium's up vector survives) and 2 position
copies. `CesiumControls.directCamera = true` (`:526`) is set but never consumed by the viewer.
Measured: this runs every `CesiumControls.update` (== every viewer update; 5/5, 13/13 above).

Bounded fix: in `Viewer.update`, skip the legacy camera write when the active controls own the
camera: `} else if (controls !== null) { controls.update(delta); if (!controls.directCamera) { …existing copy/rotation block… } }`
(or guard on `controls === this.cesiumControls`). Keep Cesium's `lookAt`, which carries the local up
vector the yaw/pitch path cannot express; orbit/earth/fp controls (`directCamera` undefined) keep
byte-identical behaviour.

### 3. Per-frame `move_speed_changed` from Cesium navigation

`CesiumControls.update` recomputes `speed = max(5, radius/2.5)` every frame (`:529`) and calls
`viewer.setMoveSpeed(speed)` (`:530`). During camera motion radius changes every frame, so
`move_speed_changed` is dispatched once per frame (measured 4/5 frames while the Cesium camera moved).
Consumers: React `SettingsPanel` `sync` → `readSettings` re-render while the drawer is open
(`panels/SettingsPanel.tsx:31-44,73-84`), the vanilla toolbar `update()`, and any host listener.
`setFOV` (`:532-535`) shows the same pattern, but the derived vertical FOV was stable here (0 events).
No `store.setState` is involved, so `PotreeViewer` itself does not re-render.

Bounded fix: quantize the pushed speed, e.g. only call when
`Math.abs(speed - viewer.getMoveSpeed()) > Math.max(0.5, viewer.getMoveSpeed() * 0.01)`
(or round to 0.1). Movement speed is a hint, not state; no UI behaviour changes.

### 4. Cesium dual loop: two independent rAF render loops by default

`Viewer` starts `renderer.setAnimationLoop(this.loop)` unless `useDefaultRenderLoop: false`
(`viewer.ts:549-551`). `setCesiumViewer` (`viewer.ts:1746-1777`) does not stop it, while a real
Cesium `Viewer` also renders its own scene on rAF. `CesiumPotreeOverlay` avoids this by creating the
viewer with `useDefaultRenderLoop: false` and driving `update()/render()` from
`scene.postRender` (`CesiumPotreeOverlay.tsx:63,80-85`), but the plain `viewer.setCesiumViewer(...)`
integration path used by `tests/browser/camera-cesium-main.js` and app code does not.

Measured on `/camera-cesium.html`: with Cesium's loop off the Potree loop produced 13 updates/2 s;
turning Cesium's loop on dropped Potree updates to 5/2 s (both loops competing on the same rAF under
SwiftShader; 62 % fewer Potree frames). Each loop also schedules its own full frame of work.

Bounded fix (integration guidance / one-line guard, not a rewrite): when the host enables Cesium's
default render loop, either create the Potree `Viewer` with `useDefaultRenderLoop: false` and call
`connectCesiumFrameLoop(cesiumViewer, () => { viewer.update(dt, ts); viewer.render(); })`, or pass
`useDefaultRenderLoop: false` to Cesium and keep Potree's loop (the fixture's choice). `setCesiumViewer`
could take an explicit `driveFromCesium` option rather than guessing; changing it silently would alter
rendering ownership.

### 5. `CameraAnimation` update hook rebuilds the whole path every frame, even idle/not playing

`new CameraAnimation(viewer)` installs the per-frame hook in the constructor
(`CameraAnimation.ts:74, 125-188`); the hook projects every control point's SVG handle, then calls
`updatePath()` (`:173`) and repositions the frustum (`:175-183`), unconditionally, whether the
animation is playing, visible, or has zero control points. `updatePath` allocates two
`CatmullRomCurve3` objects, two 101-sample arrays, `setPositions`, `computeBoundingSphere` and
`computeLineDistances` (`:338-383`). Measured with 6 control points while **not playing**:
10 calls/3 s, 41.7 ms total → **4.2 ms per frame**, ~25 % of a 60 fps JS budget, for geometry that
cannot change between frames. Projects loaded from `LoadProject.ts:217` create these objects for
every saved animation.

Bounded fix: add a path-dirty flag invalidated by `createControlPoint`/`removeControlPoint`/curve-type
changes; call `updatePath()` only when dirty (and once on `play()`); skip the frustum/handle work when
`!this.node.visible && !this.isPlaying()`. Alternatively install the hook only while the animation is
selected/visible and remove it in `setVisible(false)`; `destroy()` already removes it.

### 6. `CesiumPotreeOverlay` recreates the Viewer on identity changes in object props

Create effect deps are `[cesiumViewer, projection, cesiumLib, projectionOptions]`
(`CesiumPotreeOverlay.tsx:102`). Callers commonly pass `projection`/`projectionOptions`/`cesiumLib`
inline; any parent render then tears down the Viewer (WebGL context, canvas, tools) and rebuilds it,
and reconnects the frame loop. The point-cloud effect keys on `[viewerInstance, pointCloudUrls]`
(`:128`); an inline `pointCloudUrls` array removes and reloads every cloud on every parent render
(`:109-126`). `React.Children.map` also clones each child with a fresh `style` object on every render
(`:148-166`) — small, but it defeats memoization of children.

Bounded fix: keep the create effect keyed on `[cesiumViewer]` and read `projection`/`projectionOptions`/
`cesiumLib` through a ref updated every render (the `optionsRef` pattern `usePotree` already uses,
`src/react/usePotree.ts:77-78`); key the load effect on a stable serialization of the URLs
(`pointCloudUrls.join('\n')`) instead of the array identity.

### 7. `usePotreeStore` recomputes every selector on every store write; no keyed subscriptions used

`src/react/usePotree.ts:22-30` invalidates the snapshot cache on any state object change (every
`setState` builds a new state), so the 4 selectors in `PotreeViewer.tsx:38-41` plus the toolbar
selector (`FloatingToolbar.tsx:547`) run on every store write. `PotreeStore` already has
`subscribeKey` (`PotreeStore.ts:106-119`) but nothing in React uses it. Measured: store writes are
rare (0 during idle and during Cesium camera motion; one per `setFOV`/`setPointBudget`/panel toggle),
so this is a low-priority cost, not a hot path. Selectors are all primitives/stable refs
(`profileTarget`), so no re-render storm. No fix required now; if selectors that allocate are added,
return memoized values or switch to `subscribeKey`.

### 8. `OrientedImageOverlay` calls two `setState` per frame

`OrientedImageOverlay.tsx:34` subscribes `checkControls` to `viewer` `update`; it runs
`setActiveControls`/`setCapturedImage` every frame (`:16-26`). With no captured image both arguments
are `null` (same value) and React bails out before scheduling, and with a capture the refs are stable,
so the cost is two no-op dispatches per frame while the component is mounted. Bounded fix if it ever
matters: only call the setters when the controls identity changes
(`if (next !== activeControls) …` via a ref), or subscribe to `controls_changed` plus the controls'
own capture event instead of `update`. Behaviour-neutral.

## Verified non-issues

- No duplicate toolbar/renderer: `Viewer` constructs the vanilla `FloatingToolbar` only inside
  `loadGUI` (`viewer.ts:1978-2015`); the React tree does not call it, so React and DOM toolbars do not
  coexist in `/ui.html`.
- `setControls` detaches exactly the outgoing controls; measured listener count stays 1.
- `PotreeViewer` itself re-renders only on panel/profile store fields; `camera_changed` does not reach it.
- Panels (`LayersPanel` scene version, `SettingsPanel`, `ClassificationFilterPanel`,
  `PointCloudPropertyPanel`) subscribe to discrete change events only; no per-frame setState.
- `viewer.ts` no longer allocates the previous-camera clone every frame (the dirty working tree
  replaced it with `_previousCamera.copy(camera)` at `viewer.ts:2695-2708`); on HEAD the clone was
  per frame. Remaining per-frame allocs in `Viewer.update` (`camera.position.clone()`,
  `visiblePointClouds = filter(...)`, `Vector2` in the animation hook) are engine-loop costs, listed
  here for awareness, not React regressions.
- `ProfileViewer` has no render loop of its own; it listens for `points_changed`/`point_selected`
  and re-sums profile points only on those events (`ProfileViewer.tsx:150-170`). It does add two
  `length_unit_changed` handlers (`:76` and `:150`), so a unit change renders the profile twice —
  cosmetic, one-shot.

## Priority

1. Finding 1 (per-frame full toolbar re-render; largest and cheapest to fix).
2. Finding 2 (duplicate camera transform work; also removes a latent conflict between the
   yaw/pitch and lookAt camera models).
3. Finding 5 (4.2 ms/frame path rebuild whenever an animation object exists).
4. Findings 3, 6, 4 (event quantization, prop-identity teardown, loop ownership guidance).
5. Findings 7, 8 (low measured cost; leave until affected code changes).
