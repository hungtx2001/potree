# N05 / N07 / N08 / N09 camera completion

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `881f3f17`.
Scope: `src/core/tools/CameraAnimation.ts`,
`src/core/navigation/CesiumControls.ts`, Cesium/input hooks in
`src/core/navigation/InputHandler.ts` (none were needed), camera
animation/fly-to/preset/projection/Cesium methods in `src/viewer/viewer.ts`.
No selection/delete/annotation/profile/material/save-load changes.

## N08 fly-to ownership and cancellation

`Viewer.zoomTo()` now owns exactly one tween and a lifecycle state:

- `getCameraAnimationState()` → `{ running, cancelled, completed, reason }`;
  `isCameraAnimationRunning()`; `cancelCameraAnimation(reason)` (idempotent,
  returns whether anything was running, emits `focusing_cancelled`).
- A second fly-to stops the first tween (`TWEEN.remove`) and reports
  `reason: 'superseded'`; no stacked position/target tweens.
- User input cancels through listeners on the active controls
  (`start`, `drag`, `mousewheel`, `dblclick`, `touchstart`, `touchmove`) and
  the input handler (`keydown`). The listeners are removed on stop/finish.
- Cancellation also happens on `Viewer.setControls` (`controls_changed`),
  `setCameraMode` (`camera_mode_changed`), `setScene`/point-cloud events
  (`scene_changed`), `setCesiumViewer` (`cesium_handoff`) and `destroy`
  (`destroy`). `destroy` removes the tween from TWEEN and from the input hooks.
- `duration === 0` applies the final pose synchronously and reports
  `focusing_finished`; the tween path reports completion from `onComplete`
  only. No wall-clock timeout is used.

`CameraAnimation` additionally stores its viewer update hook, exposes
`isPlaying()`, and has `destroy()`/`destroyUpdateHook()` so repeated
construction or scene teardown cannot leave a permanent `update` listener.
`play()`/`stop(reason)` emit `play`/`stop` events.

## N05 fit to screen

Verified on the real `lion_takanawa_las` fixture: after perspective
`fitToScreen(1, 0)` every one of the 8 world bounding-box corners projects to
`|x|,|y| <= 1` and `-1 <= z <= 1`; `camera.near > 0`, `camera.far > farthest
corner`, `nearest > near`, and the view pivot equals the box center (<1e-3).
An animated fit from an off-center pose lands on the same framing.

Found and fixed: orthographic fit previously used the perspective camera
clone's distance and only changed `view.radius` by accident. `zoomTo` now
computes the orthographic radius from the bounding sphere plus aspect
(`radius = R * max(1, aspect)`) and positions the camera at
`center - direction * radius`, which is the actual ortho zoom lever.

## N07 projection

Browser fixture assertions (without Cesium):

- perspective matrix `m[15] = 0`, ortho `m[15] = 1`; both matrices differ;
- center-pixel rays intersect the view pivot in both projections (<0.05);
- perspective/ortho center and off-center ray directions agree with the
  camera forward vector (ortho off-center included);
- perspective rays share the camera origin, ortho rays start at distinct
  near-plane points (`originDelta > 1`);
- a lateral offset moved along the view direction keeps its screen size in
  ortho and shrinks in perspective;
- orthographic point size follows zoom: the shader's active `uOrthoHeight`
  uniform equals `cameraO.top - cameraO.bottom`, halves when `view.radius`
  halves, and `Utils.projectedRadius` for a fixed world radius doubles. This
  reads the actual shader uniform (`viewer.pRenderer.shaders`), not pixels.

## N09 Cesium handoff

Runtime is available via the optional peer, without touching the shared
`node_modules` or `package.json`:

```sh
npm pack cesium@1.127.0 --ignore-scripts --pack-destination /tmp
mkdir -p /tmp/cesiumpkg
tar -xzf /tmp/cesium-1.127.0.tgz -C /tmp/cesiumpkg
```

`tests/browser/camera-cesium.spec.ts` routes `/cesium/**` to
`/tmp/cesiumpkg/package/Build/Cesium`, sets `window.CESIUM_BASE_URL`, and
creates a real `Cesium.Viewer` with `baseLayer: false`,
`EllipsoidTerrainProvider`, no ion token, and `useDefaultRenderLoop: false`
(the fixture checks camera ownership, not globe rendering; Cesium's own
SwiftShader loop starves the Potree rAF clock in headless Chromium). A forged
local CRS (`1e-5 deg/m`, lon 15, lat 47) maps scene metres to WGS84.

Verified against the real runtime:

- Cesium is the camera owner: `setView` moves Potree position/radius/pitch
  (height 40, lon offset 10 m → scene `[10, 0, 40]`);
- input ownership: Cesium SSC `enableInputs` true and Potree canvas
  `pointer-events: none` in globe mode; `setToolActive(true)` flips both for
  tools and restores them on release;
- feedback loop: a Potree preset/fit in Cesium mode wins — fit keeps all
  corners in frustum, `syncToCesium` pushes the pose back, and the next
  Cesium frames do not undo it;
- mode switch: `setControls(orbitControls)` destroys `CesiumControls`,
  restores SSC input and canvas pointer events, clears
  `inputHandler.cesiumControls`, and removes the controller from
  `inputHandler.inputListeners`.

Source fixes: `CesiumControls.update` no longer overwrites a running Potree
fly-to, `destroy()` removes itself from the input handler (direct destruction
previously leaked the listener), and a Potree→Cesium push carries
`view.radius` until the Cesium camera actually moves. Cesium cannot infer the
orbit radius from camera height, so without that the pivot snapped by ~4.2 m
after a fit. `computeCesiumCameraFrame`/`verticalFovDegrees` remain unchanged.

## Verification commands and results

Run from `/home/ubuntu/dev/potree`:

| Command | Result |
|---|---|
| `npx tsc --noEmit` | PASS, no output |
| `npx vitest run tests/core/camera-animation.test.ts` | PASS, 12/12 |
| `npm run build` | PASS, ESM dist + declarations |
| `npx playwright test -c tests/browser/playwright.config.ts camera-cesium.spec.ts` | PASS, 7/7 in 34.1 s (port 4173 free before start) |

Unit coverage: instant/supersede/cancel/input/controls-mode/dataset/destroy
state transitions, orthographic fit radius, Cesium update suppression during
a Potree fly-to, direct `destroy()` listener removal and input restoration,
tool-active input transfer, and synced-radius persistence/drop.

Browser coverage: `tests/browser/camera-cesium.spec.ts` with
`tests/browser/camera-cesium.html` + `tests/browser/camera-cesium-main.js`.

## Remaining limits

- Cesium 1.127 is not vendored. Without
  `/tmp/cesiumpkg/package/Build/Cesium/Cesium.js` the N09 test skips with the
  provisioning message above; N05/N07/N08 still run. This is the exact BLOCKED
  condition for a fresh checkout. Installing Cesium into the shared
  `node_modules` or `package.json` is not required and was not done.
- The Cesium fixture verifies camera/input handoff, not globe rendering;
  Cesium's render loop is disabled for the headless SwiftShader starvation
  described above.
