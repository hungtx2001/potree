# Camera Sync Root Cause — Potree ↔ Cesium

**Status:** evidence collection and root-cause analysis only. No production code changed.
**Repo:** `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, HEAD `c066786d`.
**Method:** read the shipped source at HEAD; every numeric example is arithmetic from the
cited constants, not a GPU or runtime measurement. Anything not confirmed by code is marked
`[UNVERIFIED]`.

Companion design doc: `docs/sdk-design/32-CAMERA-SYNCHRONIZATION.md`.
The prior completion note (`docs/functional-audit/agents/camera-cesium-completion.md`)
claims camera/input **handoff** only; it explicitly does not prove CRS correctness. The
browser test it cites asserts `view.radius ≈ 30` for a camera whose look point is 100 m
away (`tests/browser/camera-cesium.spec.ts:358`), i.e. the test encodes defect D1.

---

## 1. System model

### 1.1 Two engines, one canvas stack

| Engine | Owns | Evidence |
|---|---|---|
| Cesium | globe render, camera pose (`positionWC/directionWC/upWC`), mouse/touch via SSC | `src/react/CesiumPotreeOverlay.tsx:57-102` |
| Potree | point-cloud render, `Scene.view`, `cameraP`/`cameraO`, tools | `src/viewer/viewer.ts:2489` |

Potree is created with `useDefaultRenderLoop: false` (`CesiumPotreeOverlay.tsx:66`) and is
driven from Cesium's `scene.postRender` (fallback: `requestAnimationFrame`) —
`CesiumPotreeOverlay.tsx:80-84`, `src/react/cesiumOverlayRuntime.ts:connectCesiumFrameLoop`.
Each tick calls `viewer.update(dt, now)` then `viewer.render()`.

Input ownership is a hard toggle, not a blend:

- globe mode: Potree canvas `pointer-events: none`, Cesium SSC `enableInputs = true`
  (`src/viewer/viewer.ts:1781-1785`, `CesiumControls.setToolActive` `CesiumControls.ts:396-410`);
- tool mode: the inverse (`CesiumControls.ts:399-406`).

So while Cesium owns input, Potree receives **no navigation events**; it only mirrors the
Cesium camera. There is no `camera_changed` listener that pushes Potree edits to Cesium.

### 1.2 The three sync directions and every call site

| Direction | Function | Called from |
|---|---|---|
| Cesium → Potree (per frame) | `CesiumControls.update()` `CesiumControls.ts:459-536` | `Viewer.update` → `controls.update(delta)` `viewer.ts:2707-2709` (the only caller) |
| Potree → Cesium (pose push) | `CesiumControls.syncToCesium()` `CesiumControls.ts:543-581` | `Viewer._finishCameraAnimation` `viewer.ts:1310-1312` (the only caller) |
| Fit/fly the Cesium camera | `CesiumControls.flyToPointCloud()` `CesiumControls.ts:587-623` | **no caller in `src/` or `tests/`**; public API only |

Consequences already visible from that table:

- `syncToCesium()` runs only when a Potree camera **animation finishes**. A non-animated view
  mutation (`View.lookAt`, `View.translate`, a tool that calls `view.position.copy`) is never
  pushed; the next `update()` silently reverts it.
- `flyToPointCloud()` is dead code inside the package. Its defects are latent for library
  consumers, not for the current demo/tests.

### 1.3 Coordinate flow today

`CesiumControls` header documents the contract (`CesiumControls.ts:10-18`):

```
Cesium ECEF -> cartographic lon/lat/height -> projection.toScene -> Potree scene x/y + raw height
Potree scene x/y/height -> projection.toMap -> lon/lat -> Cartesian3.fromDegrees(x, y, sceneZ)
```

Two independent sources feed `projection`:

1. `Viewer._resolveCesiumProjection` (`viewer.ts:1800-1829`): when `options.sceneCRS` or
   `options.utmZone` is given, builds `proj4('EPSG:4326', crs)` for **`toScene` only** and
   passes the caller's `toMap` through unchanged (`viewer.ts:1822`).
2. The caller's projection object otherwise (`viewer.ts:1801-1802`), as in the test fixture,
   which forges a 1e-5 deg/m local CRS (`tests/browser/camera-cesium-main.js:212-221`).

The point cloud's own `metadata.projection` is parsed (`src/core/loader/OctreeLoader.ts:362`),
stored on the cloud (`src/core/octree/PointCloudOctree.ts:208`) and exposed as
`Viewer.getProjection()` for the **first** cloud only (`viewer.ts:1548-1556`). Cesium sync
never reads it.

### 1.4 Scene frame today (important for the offset/anchor question)

`OctreeLoader.load` takes the metadata bounding box, subtracts its min and stores that min as
`octree.offset` (`OctreeLoader.ts:353-367`). The point-cloud object is then translated back to
the same min (`PointCloudOctree.ts:154-155`), and node vertices are decoded relative to it
(`OctreeLoader.ts:141-155`). Net effect:

```
world_point = octree.offset + local_vertex
view.position / bounding box = source CRS coordinates (easting, northing, elevation)
```

So **today** there is no scene-level anchor that would make raw `view.position.z` relative:
the advisory is correct. The altitude defect in `syncToCesium` needs an explicit second
cause — a non-ellipsoidal (orthometric) vertical datum — or a future `SpatialFrame` origin.
The x/y defect needs a mismatched `toMap`/`toScene` or a different cloud CRS.

---

## 2. Candidate verdicts

| # | Candidate | Verdict | Anchor evidence |
|---|---|---|---|
| 1 | `radius = camera ellipsoidal height`, not eye→pivot | **CONFIRMED** | `CesiumControls.ts:228` |
| 2 | `_syncedRadius`/`_syncedPose` 1e-9/1e-12 exact-pose workaround | **CONFIRMED** | `CesiumControls.ts:341-343,449-455,495-504` |
| 3 | `syncToCesium` uses `view.position.z` as WGS84 height; `toMap` for x/y | **CONFIRMED** for vertical datum / asymmetric `toMap`; **LATENT** for an anchor (no anchor exists today) | `CesiumControls.ts:568-579`, `viewer.ts:1822` |
| 4 | `flyToPointCloud` mixes ellipsoid height with height-above-ground | **CONFIRMED** (latent: no caller) | `CesiumControls.ts:611-613` |
| 5 | One global `toScene`/`toMap` for multiple clouds / local clouds | **CONFIRMED** | per-cloud CRS `PointCloudOctree.ts:208` unused; `viewer.ts:1548-1556` |
| 6 | Roll dropped / Euler ZXY causes visible mismatch | **PARTIAL** — per-frame roll is **REFUTED**; loss on round-trip is **CONFIRMED** | `CesiumControls.ts:510-524`, `viewer.ts:2713-2721` |
| 7 | Pitch sign / clamp at nadir/horizon | **REFUTED** as a sign bug; near-nadir yaw jitter **CONFIRMED** (minor) | `View.ts:43-62`, `CesiumControls.ts:226-228` |
| 8 | Per-frame `setFOV` / `setMoveSpeed` side effects | **CONFIRMED** (event/React churn, not math) | `CesiumControls.ts:529-535`, `viewer.ts:833-838,1082-1089` |
| 9 | Lifecycle: animation ownership, destroy, mode switch, overlay re-creation | **MIXED** — destroy/ownership sound; overlay identity churn and non-animated unsynced edits **CONFIRMED** | `CesiumPotreeOverlay.tsx:102`, `viewer.ts:1296-1313` |

---

## 3. Confirmed defects

### D1 — `view.radius` is the camera's ellipsoidal height (P0)

`computeCesiumCameraFrame` builds the frame from three Cesium points
(`CesiumControls.ts:180-219`): position, `position + direction*100` (target), and
`position + up*100` (up), with `lookDistance = 100` default (`CesiumControls.ts:173`).
The target is therefore exactly 100 scene-metres ahead of the eye, but the returned radius is

```
out.radius = max(1, cartPos.height)          // CesiumControls.ts:228
```

while `View.radius` is defined and consumed as the eye→pivot distance:
`getPivot() = position + direction*radius` (`View.ts:82-84`), set to `|target-position|` by
`lookAt` (`View.ts:64-79`), and used as the orbit/zoom lever (`OrbitControls.ts:59,98,183,
242-264`), as the orthographic frustum half-size (`viewer.ts:2991`), and for tool focus
(`Annotation.ts:738-749`).

Worked error, dataset at 500 m ellipsoidal height, camera 50 m from the pivot:

```
true radius      = 50 m
assigned radius  = 500 m      (camera ellipsoidal height)
absolute error   = 450 m      relative = 10x
```

Dataset at 1500 m, same 50 m viewing distance:

```
assigned radius = 1500 m, error = 1450 m, relative = 30x
```

The existing fixture is the cleanest minimal case: Cesium camera at height 30 m looking
straight down; the target is `100·directionWC` below, i.e. 100 m from the eye, yet the test
asserts `view.radius ≈ 30` (`tests/browser/camera-cesium.spec.ts:357-358`). The asserted
pivot is 30 m below the camera while the rendered screen centre is 100 m below it.

**Symptom.** After any Cesium camera move, `view.getPivot()` sits at the camera's altitude
distance along the view ray, not at the surface point under the crosshair. Orthographic mode
jumps 10-30x in scale (`viewer.ts:2991`). Fly-to animations interpolate the pivot from a point
hundreds of metres beyond the target (`zoomTo` uses `view.getPivot()` as `startTarget`,
`viewer.ts:1345-1346`), producing overshoot/arcing. `moveSpeed` is derived from the bogus
radius (`CesiumControls.ts:529`), so navigation speed is 10-30x too high.

**Blast radius.** Every Cesium-driven camera frame, both camera types, ortho scale, tools that
use the pivot (annotation focus, zoom-to), and the fly-to start pose. Not the rendered image
while Cesium owns the camera: `cameraP` is positioned/oriented from the Cesium pose directly
(`CesiumControls.ts:514-524`), so the picture is right and the *model* of the view is wrong.

**Minimal repro.** Load any cloud, attach Cesium at ellipsoidal height 500, look 50 m away at
the cloud; read `view.radius` (500) and `|view.position - centreRayHit|` (50).

### D2 — exact-pose radius retention is a 1-frame workaround (P0, same root as D1)

`syncToCesium()` stores `_syncedRadius = view.radius` and a bit-copy of the Cesium pose
(`CesiumControls.ts:575-580`). `update()` reuses that radius only while

```
|posWC - snapPos| <= 1e-9 m
|dirWC - snapDir| <= 1e-12
|upWC  - snapUp | <= 1e-12
```

(`CesiumControls.ts:296-303,449-455`). Any real Cesium interaction, `flyTo` step, or a
recomputation that differs by one double ULP fails the test, `_syncedRadius` is dropped
(`CesiumControls.ts:499-502`) and D1 takes over. At the scene origin double ULP is ~1e-9 m
(§4), so the position tolerance is effectively "bit-identical".

**Symptom.** Potree `fitToScreen()` looks correct for the frames where Cesium is untouched
(and the browser test passes, `camera-cesium.spec.ts:393-398`), then the first millimetre of
Cesium movement snaps the pivot by `|height − radius|` — 450 m in the D1 example. The user
sees the orbit centre jump the instant they touch the globe.

**Blast radius.** Any workflow that fits in Potree then navigates in Cesium; the unit test
pins this behaviour as intended (`tests/core/camera-animation.test.ts:299-308`).

### D3 — `syncToCesium` treats scene z as an ellipsoidal height (P0)

```ts
headingPitchBetween([lon, lat, view.position.z], [lonT, latT, targetZ])   // :568-569
destination: Cartesian3.fromDegrees(lon, lat, view.position.z)             // :577
```

`view.position` is source-CRS coordinates (§1.4), so x/y are legitimately projected metres;
z is whatever vertical datum the source used. Cesium's `fromDegrees(..., height)` expects
**ellipsoidal** height. If the cloud is orthometric (EGM96/EGM2008, the default for LAS/LAZ
and most national grids), the camera altitude is wrong by the geoid undulation N:

```
ellipsoidal = orthometric + N
```

Typical |N| is 10-50 m (e.g. N ≈ +45 m over the Alps; `[UNVERIFIED]` exact value at
47°N 15°E without a geoid grid). Effect: camera placed 10-50 m above/below the cloud's
true ellipsoidal position; near-horizontal views show the cloud offset vertically, and the
pushed pivot/radius differ from the Cesium-derived ones.

Second, independent cause: `_resolveCesiumProjection` replaces only `toScene`
(`viewer.ts:1820-1828`) and keeps the caller's `toMap`. When `options.sceneCRS` is used with
a `toMap` built for another CRS (or an identity stub), the outbound push is inconsistent with
the inbound read even though both use "the projection".

Third, latent: `syncToCesium` also does not apply any scene anchor. There is none today
(§1.4), but a `SpatialFrame` origin (31-GEOSPATIAL-CORE) would make raw z relative and this
line silently wrong by the anchor height.

**Minimal repro.** Cloud in EPSG:25832 with orthometric heights (H=500, N≈+45), Cesium view
at H=500; `syncToCesium` sends 500 where 545 is required. Compare
`camera.positionCartographic.height` to the cloud's ellipsoidal height.

### D4 — `flyToPointCloud` mixes "height above ellipsoid" and "height above ground" (P1, latent)

```ts
const horizontalExtent = Math.max(size.x, size.y);
const fitted = flyToCameraHeight(horizontalExtent, fov);      // height above the target
const cameraHeight = Math.max(fitted, center.z + size.z * 2); // CesiumControls.ts:608-611
const destination = Cesium.Cartesian3.fromDegrees(lon, lat, cameraHeight); // :613
```

`fitted` is a distance from the target (height needed to fit the extent), while
`center.z + size.z*2` is an absolute ellipsoidal altitude. They are not comparable.

Worked example 1: bbox 1000×1000×20 m, ground elevation 500 m, fov 60.
`fitted = 1000/2/tan(30°) = 866 m`; floor `= 500+40 = 540`; `max = 866`. Correct altitude for
framing the horizontal extent from the ground is `500 + 866 = 1366`. The camera is 500 m too
low: at 366 m above ground the half-footprint is `366·tan(30°) = 211 m`, so a 500 m
half-extent does not fit — the cloud overflows the screen by ~2.4x.

Worked example 2: same cloud at 1500 m: `max(866, 1540) = 1540`, correct 2366 — 826 m low.

Worked example 3: cloud below the ellipsoid (Dead Sea, −430 m): `max(866, −390) = 866`,
i.e. 1296 m above the cloud — 1.5x too far; the cloud shrinks instead of filling the view.

**Blast radius.** Only consumers of the public `flyToPointCloud()`; not called internally.

### D5 — one global projection for a multi-CRS or local scene (P0 for mixed datasets)

Scene coordinates are per-cloud source coordinates (`OctreeLoader.ts:353-367`,
`PointCloudOctree.ts:154-155,208`), but `CesiumControls` carries one `projection`
(`CesiumControls.ts:308,347-361`) and `Viewer.getProjection()` returns the first cloud's
metadata (`viewer.ts:1548-1556`). Therefore:

- **Two georeferenced clouds in different CRSs** (e.g. EPSG:25832 and EPSG:25833): the same
  physical point has different scene coordinates per zone. At 47°N, 6° of longitude is
  `6 · 75 919.7 m = 455 518 m`; a point with E=500 000 in zone 33 is ≈ E=955 518 in zone 32.
  Passing both clouds' coordinates through one `toScene`/`toMap` puts the Cesium camera (and
  the pushed back pose) ~455 km away from the other cloud. Failure is total (not a few
  metres), and silent: `projectToScene` only rejects non-finite results.
- **A `local` cloud** (no `metadata.projection`, arbitrary model coordinates): `toScene`
  invents a georeference; the Cesium camera lands at a meaningless lon/lat and the reverse
  push is meaningless. There is no representation of "this scene cannot be synced".

**Minimal repro.** Load the 25832 and 25833 variants of one cloud; fit in Cesium. Only one
appears under the camera; the offset is the zone difference (~455 km at this latitude).

**Fix owner.** 31's LayerManager must resolve this (single scene frame; reproject or reject a
layer); 32 §7 then consumes one `SpatialFrame` and only reports `camera_sync_degraded` when a
layer bypassed resolution. The camera cannot repair a mixed-CRS scene by itself.

### D6 — roll survives rendering but not the round-trip (P2)

Per frame, `update()` rebuilds the three camera's up from the projected Cesium up point and
calls `lookAt` (`CesiumControls.ts:510-524`), and `viewer.update` deliberately does not
overwrite orientation for `directCamera` controllers (`viewer.ts:2711-2721`). `lookAt`
encodes any roll held in `up`, so **per-frame rendering matches Cesium including roll** —
candidate "roll is dropped" is refuted for the display path.

What is lost:

- `View` has only `yaw`/`pitch` (`View.ts:5-6,43-62`); `view.direction` is a pure 2-DOF
  direction. Roll is not representable.
- Reverse sync sends `roll: 0` (`CesiumControls.ts:578`), and `zoomTo` rebuilds the camera
  rotation as Euler ZXY from yaw/pitch only (`viewer.ts:1356-1362`).

So a non-zero Cesium roll is rendered correctly until any Potree-owned camera action
(preset, fit, zoom-to, tool focus), which snaps roll to zero, and until the next
`syncToCesium`, which pushes roll 0 to Cesium. Cesium's default SSC input does not normally
roll the camera, so the visible trigger is programmatic `camera.setView/flyTo` with roll, VR,
or future oblique-view features. Math proof: for a camera whose up is tilted by angle φ about
the view axis, `lookAt` reproduces φ exactly (the basis is rebuilt from the given up), while
`View.direction` returns only the axis; reconstructing the rotation from yaw/pitch yields the
ZXY Euler with φ=0.

### D7 — pitch/yaw at nadir: sign correct, yaw jitter near vertical (P3)

`pitch = atan2(dz, horizontal)` (`CesiumControls.ts:227`) has the same sign convention as
`View.direction`: positive pitch raises +Y toward +Z (`View.ts:43-49`), and `View.pitch`
clamps to ±π/2 (`View.ts:19-20,39-41`). At exact nadir `horizontal = 0` gives `-π/2`
(look down) and `yaw = null`, which `update()` interprets as "keep the previous yaw"
(`CesiumControls.ts:226,489-491`) — correct. Horizon (`dz=0`) gives pitch 0.

Residual defect: the yaw is computed from a scene-space horizontal delta of one 100 m step
(`CesiumControls.ts:173,221-226`). At 89.99° down, that delta is ~0.017 m; any ±1 cm
projection/quantization noise rotates yaw by tens of degrees. The direction is almost
correct (pitch dominates) but the `View` yaw jumps, and a subsequent preset/zoom-to inherits
it. The threshold `horizontal > 1e-4` (0.1 mm) is far below the noise floor.

### D8 — per-frame `setMoveSpeed` / `setFOV` are event churn (P1 perf)

`update()` calls both every frame (`CesiumControls.ts:529-535`).

- `setMoveSpeed` dispatches `move_speed_changed` whenever the number changes
  (`viewer.ts:833-838`). With `speed = max(5, radius/2.5)` and radius = camera height, the
  value changes continuously while the Cesium camera changes altitude → an event every frame.
  `SettingsPanel` subscribes to `move_speed_changed` and re-renders on it
  (`src/react/panels/SettingsPanel.tsx:33-41`). That is a React render per camera frame while
  the panel is mounted — exactly the cost the toolbar avoids for `camera_changed`
  (`src/react/FloatingToolbar.tsx:549`).
- `setFOV` (`viewer.ts:1082-1089`) calls `store.setState({fov})`, which notifies store
  listeners, whenever Cesium's frustum-derived vertical FOV differs. It is stable unless the
  Cesium viewport aspect changes, so the cost is resize-bounded, but it also means the
  Potree FOV is *owned* by Cesium with no hysteresis; aspect ratio rounding can flip it.
- Both are pure side effects of a per-frame mirror; they do not affect the camera math.

### D9 — lifecycle: mostly sound, two real defects (P1)

Verified sound:

- `update()` guards `enabled/_destroyed/scene/cesiumViewer/ellipsoid/camera/projection`
  (`CesiumControls.ts:461-466`) and skips during a Potree animation
  (`CesiumControls.ts:468-471`).
- `destroy()` is idempotent, restores pointer events and SSC input, and removes itself from
  the input handler (`CesiumControls.ts:417-457`); covered by
  `tests/core/camera-animation.test.ts:257-278`.
- `setControls` destroys the old Cesium controller and clears `inputHandler.cesiumControls`
  (`viewer.ts:750-771`); mode switch asserts restoration (`camera-cesium.spec.ts:400-408`).
- Frame-loop subscription is disposed before `viewer.destroy()`
  (`CesiumPotreeOverlay.tsx:89-101`).

Defects:

1. **Overlay re-creation on prop identity.** The effect deps include `projection`,
   `projectionOptions`, `cesiumLib` (`CesiumPotreeOverlay.tsx:102`). Callers naturally pass an
   inline projection literal (the fixture does, `camera-cesium-main.js:212-221`); every parent
   render then destroys the Viewer (WebGL context, scene, loaded clouds) and rebuilds it,
   resetting the camera. Same for `pointCloudUrls` (`CesiumPotreeOverlay.tsx:128`).
2. **Non-animated Potree edits are never pushed.** `syncToCesium` is called only from
   `_finishCameraAnimation` (`viewer.ts:1310-1312`). A tool that writes `view.position` /
   `view.lookAt` outside `zoomTo` is reverted by the next `update()` with no event. There is no
   `camera_changed` fallback.

The DeviceOrientationControls teardown is handled in `Viewer.destroy`
(`viewer.ts:1886-1893`) and does not affect camera sync; excluded.

---

## 4. Precision and thresholds (why ε is what it is)

Scene coordinates are source-CRS metres: 500 000 E, 5 400 000 N is typical for UTM.

| Representation | ULP at 5.4e6 | ULP at 5e5 | Consequence |
|---|---|---|---|
| float64 (JS `number`, `THREE.Vector3`) | 1.2e-9 m | 1.2e-10 m | 1 µm tolerance is safe; 1 mm is comfortable |
| float32 (GPU upload of raw world coords) | 0.64 m | 0.06 m | **never** upload raw world coords; 1 mm unattainable |
| float32 on local vertex coords after offset subtraction (≤1 km) | 1.2e-4 m | — | sub-mm inside one cloud |

Rendering keeps precision because `modelViewMatrix` is assembled in float64 on the CPU
(cloud offset and camera translation cancel before the float32 upload) while vertices are
already offset-local (`OctreeLoader.ts:141-155`). Therefore:

- **1e-3 m (1 mm)** is a meaningful hard threshold for pivot/eye invariants and round-trips
  in JS and in the rendered model at UTM offsets.
- **1e-6 m (1 µm)** is achievable for pure double round-trip assertions
  (`frame.toScene(transform.fromWgs84(transform.toWgs84(frame.toCrs(p))))) - p`) and is the
  right threshold for unit tests.
- **1e-8 rad** is the meaningful direction threshold (~0.06 mm lateral at 1 km).
- The existing 1e-9 m / 1e-12 direction "same pose" test (`CesiumControls.ts:296-303`) is
  below double ULP at UTM offsets and must not be the design's correctness mechanism; it is
  only a change detector.

---

## 5. What would have caught each defect

| Defect | Test that fails today |
|---|---|
| D1 | Assert `view.radius == |view.position − screen-centre ray hit|` (fixture: 100, actual 30) |
| D2 | After fit, move the Cesium camera by 1 mm, assert pivot drift < 1 mm (actual 450 m) |
| D3 | Cloud with known orthometric height + N; assert Cesium camera height = H+N |
| D4 | `flyToPointCloud`, assert 8 bbox corners inside NDC and camera altitude = ground + fitted |
| D5 | Two clouds, different zones; assert both are separately projectable or a typed error |
| D6 | `setView(roll=30°)`; assert `cameraP` up and the pushed roll are preserved |
| D7 | Pitch −89.99° with 1 cm noise; assert yaw drift < 0.1 rad |
| D8 | Spy on `move_speed_changed`; assert 0 dispatches while altitude changes smoothly |
| D9 | Rerender the overlay with an equal-but-new projection object; assert same Viewer |

---

## 6. Unverified / out of scope

- Exact EGM96/EGM2008 undulation at the test location. `[UNVERIFIED]`; the design must take
  N from the `SpatialFrame` vertical policy, not a constant.
- Cesium `setView` updating `positionWC/directionWC/upWC` synchronously. The current test
  relies on it (`camera-cesium.spec.ts:358` passes), so this holds for 1.127.
- Whether any consumer calls `flyToPointCloud` (none in this repo).
- GPU pixel acceptance. Not claimed; the browser tests assert frustum/NDC and camera state.
