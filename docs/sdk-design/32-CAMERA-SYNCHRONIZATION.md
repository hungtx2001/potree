# 32 — Camera Synchronization (Potree ↔ Cesium)

**Status:** design only. No `src/**` or `tests/**` change in this document.
**Inputs:** `docs/sdk-design/research/camera-sync-rootcause.md` (evidence, file:line, numbers).
**Depends on:** `31-GEOSPATIAL-CORE.md` for `SpatialFrame` / `CoordinateTransform`. This document
consumes that contract and does not redesign it.
**Prior completion claim:** camera/input *handoff* only; CRS correctness was never proven.

---

## 1. Problem in one paragraph

`CesiumControls` mirrors a Cesium camera into `View` by copying eye position and yaw/pitch,
then inventing `View.radius` from the camera's **ellipsoidal height**
(`CesiumControls.ts:228`). `View.radius` is an eye→pivot distance everywhere else
(`View.ts:82-84`, `OrbitControls.ts:242-264`, `viewer.ts:2991`). The two definitions diverge
by 450-1450 m for ordinary terrain, and the only mitigation is an exact-pose cache that drops
on the first Cesium interaction (`CesiumControls.ts:495-504`). Vertical datum, per-cloud CRS,
roll and `flyToPointCloud` add independent errors. Fix: make the pivot explicit state, make
every coordinate go through `CoordinateTransform` + `SpatialFrame`, and let 31's layer
resolution decide whether sync is available rather than one closure.

---

## 2. System model (as built, to be preserved)

| Concern | Owner | Evidence |
|---|---|---|
| render loop | Cesium `scene.postRender` drives `viewer.update/render` | `CesiumPotreeOverlay.tsx:80-84` |
| pointer input (globe mode) | Cesium SSC; Potree canvas `pointer-events:none` | `viewer.ts:1781-1785` |
| pointer input (tool mode) | `CesiumControls.setToolActive` flips both | `CesiumControls.ts:396-410` |
| camera pose while Cesium active | Cesium; Potree mirrors into `View` + `cameraP/cameraO` | `CesiumControls.ts:459-536` |
| camera animations/fits | Potree `zoomTo`/`fitToScreen` owns the tween; pushes back on finish | `viewer.ts:1296-1313,1447-1453` |
| CRS | caller-provided `CesiumProjection` (`toMap`/`toScene`) | `CesiumControls.ts:86-95` |

Keep all of that. Three changes only: **state** (pivot), **conversion** (`SpatialFrame`),
**selection** (per-layer frame).

---

## 3. `31` contract consumed (as written there)

`31-GEOSPATIAL-CORE.md` §4.1-§4.3 defines the types; 32 uses them without redefining them.
Required by camera sync:

```ts
class SpatialFrame {                         // 31 §4.2, immutable
  readonly anchor: [number, number, number];       // CRS coords, float64
  readonly orientation: [number, number, number, number];
  readonly unitScale: number;
  readonly crs: CrsDefinition;
  toScene(crs: [number, number, number]): [number, number, number];
  toCrs(scene: [number, number, number]): [number, number, number];
}

class CoordinateTransform {                  // 31 §4.3, compiled once
  toWgs84(crs: [number, number, number]): [lon, lat, hEll];  // vertical part of the contract
  fromWgs84(lonlat: [lon, lat, hEll]): [number, number, number];
}

class Viewer {
  getSceneFrame(): SpatialFrame;             // 31 §8
  setSceneFrame(frame: SpatialFrame): void;
}

interface CrsDefinition {                    // 31 §4.1
  readonly vertical: VerticalDatum;          // kind: ellipsoidal | orthometric | unknown
}
```

Camera sync therefore performs exactly the chain 31 §8 requires:

```
ECEF -> cartographic (lon, lat, hEll)
     -> CoordinateTransform.fromWgs84 -> CRS (E, N, H)
     -> SpatialFrame.toScene -> scene coords
```

and the reverse. It never assumes `scene == CRS` and never reads `View.position` as raw CRS
coordinates.

**Camera-local caches (owned by `CesiumControls`, not by 31).** Because `CoordinateTransform`
and `SpatialFrame` must not run per frame, `CesiumControls` derives and caches, per eye vicinity:

```ts
interface CameraBasis {
  crs: CrsDefinition;
  originLonLat: [number, number];
  east: Vec3; north: Vec3; up: Vec3;   // unit vectors in scene space
}
```

built by evaluating `toScene(fromWgs84(...))` at the eye and at eye + 1 m east/north/up
(three calls), refreshed when the eye moves > 1 km from `originLonLat` or the scene frame
changes. No proj4 call on the per-frame path (I8). If 31 later exposes a basis helper, use it;
this cache is the minimum 32 needs and does not modify 31.

The legacy `CesiumProjection` (`toMap`/`toScene`) is adapted into this chain by the shim in
§9 step 5 until 31 lands.

---

## 4. New state model

`CesiumControls` keeps:

| State | Meaning | Updated when |
|---|---|---|
| `eyeScene: Vec3` | mirror of Cesium `positionWC` | every `update()` |
| `dirScene: Vec3` | mirror of Cesium direction | every `update()` |
| `pivotScene: Vec3` | the orbit anchor, scene coords | Potree camera actions; Cesium pan; degenerate reset |
| `radius` | **derived**: `|eyeScene − pivotScene|` | every frame (derived, never assigned from height) |
| `frame: SpatialFrame` | the viewer's scene frame (`viewer.getSceneFrame()`) | frame attach/change |
| `transform: CoordinateTransform` | WGS84 ↔ frame CRS | frame attach/change |
| `basis: CameraBasis` | cached ENU→scene basis for the current eye vicinity | eye moved > 1 km; frame change |
| `syncState` | `'ready' | 'local' | 'degraded'` | frame/layer change |
| `roll` | optional, signed angle of camera up about the view axis | every frame from Cesium up |

Delete `_syncedRadius` and `_syncedPose` (`CesiumControls.ts:341-343,449-455,495-504`).
They existed only because the radius had no stable definition. With `pivotScene` the radius
is always `|eye − pivot|` and needs no pose matching.

`View` gains `roll: number` (default 0). `View.direction` stays 2-DOF; `roll` is carried
separately so it can be pushed back. Consumers that cannot express roll keep working.

---

## 5. Conversion rules (no raw coordinate reaches Cesium)

1. **Inbound (Cesium → Potree).**
   `cart = ellipsoid.cartesianToCartographic(positionWC)` →
   `transform.fromWgs84([lon, lat, cart.height])` → `frame.toScene([E, N, H])`.
   Never `out.position[2] = cartographic.height` (`CesiumControls.ts:211`) and never
   `out.position[0..1] = toScene(lon, lat)` directly: the frame anchor/orientation/unitScale
   must be applied.
2. **Outbound (Potree → Cesium).**
   `frame.toCrs(scene)` → `transform.toWgs84` → `(lon, lat, hEll)` →
   `Cartesian3.fromDegrees(lon, lat, hEll)`. Never `fromDegrees(..., view.position.z)`
   (`CesiumControls.ts:577`).
3. **Vertical is part of the transform, not of the camera.** `CoordinateTransform` accepts and
   returns WGS84 ellipsoidal heights; the `CrsDefinition.vertical` policy decides the CRS-side
   height (`h = H + N` for orthometric). If `vertical.kind === 'unknown'` or an orthometric
   definition lacks a geoid model, 31 throws `VERTICAL_DATUM_MISMATCH`; the camera must surface
   that as `syncState = 'degraded'` and refuse `syncToCesium` rather than assume ellipsoidal.
   The geoid is sampled once per transform creation, never per frame.
4. **Direction.** Do not derive scene direction from a second projected point
   (`CesiumControls.ts:184-219`). Convert the Cesium ENU direction through the cached basis:
   `dirScene = E·east + N·north + U·up`, normalize. Exact at any tilt including nadir; removes
   the near-vertical yaw noise (D7).
5. **Up/roll.** Same basis for camera up; `roll` is the signed angle between the projected up
   and the ENU up about the view axis.
6. **Local layer.** `SpatialFrame` may exist with `crs = local` (31 §4.2/§8). `toCrs` then has
   no georeferenced target: `syncState = 'local'`, `syncToCesium`/`flyToPointCloud` return
   `false` with `reason: 'local-crs'`. The caller's explicit projection prop remains the only
   escape hatch, and it must be supplied as a scene CRS, not inferred from `view.position`.

---

## 6. Pivot algorithm

### 6.1 `update()` (Cesium → Potree), per frame, zero allocation

```
cart  = ellipsoid.cartesianToCartographic(camera.positionWC)
crs   = transform.fromWgs84([cart.lon, cart.lat, cart.height])
eye   = frame.toScene(crs)                           // scratch
basis = cached CameraBasis(eye, frame, transform)
dir   = normalize(basis.east*dirWC.x + basis.north*dirWC.y + basis.up*dirWC.z)
up    = same with upWC

dEye  = eye - previousEye                            // scratch
perp  = dEye - dir*dot(dEye, dir)                    // removal of the dolly component

if (!pivotValid)                       pivot = eye + dir*fallbackRadius
else if (|perp| > PAN_EPS)             pivot += perp            // translation moves the anchor
// pure dolly (|perp| <= PAN_EPS): pivot stays, radius changes
if (|eye - pivot| < MIN_RADIUS)        pivot = eye + dir*fallbackRadius
if (dot(pivot - eye, dir) <= 0)        pivot = eye + dir*fallbackRadius   // pivot behind camera

radius = |eye - pivot|                               // >= MIN_RADIUS by construction
view.position = eye
view.yaw, view.pitch = dir -> 2-DOF
view.radius = radius
view.roll = rollFromBasis(up, dir)
cameraP.position = eye; cameraP.up = up; cameraP.lookAt(pivot)   // roll preserved
cameraO likewise
```

Properties by construction:

- `radius == distance(eye, pivot)` after every frame (invariant I1).
- An orbit (direction change, eye on a sphere around the pivot) does not move the pivot;
  the radius is the true distance, not the altitude.
- A pan (eye moves perpendicular to the view direction) translates the pivot with the eye, so
  the radius does not grow.
- A dolly (eye moves along the view direction) leaves the pivot fixed and changes the radius —
  which is what zoom means.

`PAN_EPS = 1e-3 m`, `MIN_RADIUS = 1e-3 m`, `fallbackRadius = clamp(previous radius, 1, 1e7)`
(100 m on first frame). Cesium's own zoom-through-zero can therefore never invert the view.

### 6.2 `syncToCesium()` (Potree → Cesium)

```
pivot    = view.getPivot()                       // eye + direction*radius, by I1
eyeScene = view.position
[lon, lat, hEll] = transform.toWgs84(frame.toCrs(eyeScene))
basis    = cached CameraBasis(eyeScene, frame, transform)
delta    = pivot - eyeScene
h        = dot(delta, basis.east), dot(delta, basis.north)   // horizontal metres
heading  = atan2(hEast, hNorth)
pitch    = atan2(dot(delta, basis.up), hypot(hEast, hNorth))
roll     = view.roll
camera.setView({ destination: fromDegrees(lon, lat, hEll),
                 orientation: { heading, pitch, roll } })
```

No `_syncedRadius`, no `_syncedPose`. The pivot survives because it lives in scene space; the
next `update()` derives `radius = |eye − pivot|` and the pivot does not jump. **This removes
D2 entirely.**

Call sites stay as today: `_finishCameraAnimation` (`viewer.ts:1310-1312`). Add one
`camera_changed`-driven push only for the cases where a Potree tool writes the view outside
`zoomTo` (see §9 step 10); if that proves noisy, expose `viewer.syncCameraToCesium()` for
tools to call explicitly. Do not push on every `camera_changed` frame — Cesium owns that
frame while it is active.

### 6.3 `fitToScreen` / `zoomTo`

These already compute the correct end pose (`viewer.ts:1316-1396`). Only the start target
improves: `startTarget = view.getPivot()` now equals the true ray anchor, so the interpolation
no longer arcs through a point at the camera's altitude. On finish, `syncToCesium` pushes the
pose and the pivot is already the fit target because `lookAt` set it. No new code path.

### 6.4 `flyToPointCloud`

```
center, size = bbox (scene)
[lon, lat, groundEll] = transform.toWgs84(frame.toCrs(center))
fitted       = flyToCameraHeight(max(size.x, size.y), fov)   // height above the target
destination  = fromDegrees(lon, lat, groundEll + fitted)
orientation  = { heading: 0, pitch: -PI/2, roll: 0 }
pivot        = center                            // set explicitly
```

Delete `center.z + size.z*2` (`CesiumControls.ts:611`). Worked numbers are in the research
doc §D4: the current formula under-frames a 1 km cloud at 500 m elevation by 500 m (866 m
instead of 1366 m).

---

## 7. Per-layer CRS (resolved by 31, consumed here)

The camera has exactly **one** scene frame: `viewer.getSceneFrame()`. 31's LayerManager
resolves each layer's CRS and either reprojects/places it into that frame or rejects the
layer (`TransformError`, 31 §5.3-§5.4). 32 therefore never keeps a CrsRegistry and never
picks a "first cloud" projection.

- **All layers in the scene frame** (`transformToScene !== null`, conformal, same CRS or
  vertex-reprojected): `syncState = 'ready'`. `update()` and `syncToCesium()` use
  `frame` + `transform`, both cached at attach.
- **Placed local layer** (`placement: SpatialFrame`, 31 §8): the layer renders in the scene
  frame, so the camera is correct for it; reverse sync still uses the scene frame. No special
  case.
- **Unplaced local layer / unknown vertical**: `syncState = 'local' | 'degraded'`. Emit
  `camera_sync_degraded { reason, layerIds }` once, expose it in the React store, and make
  `syncToCesium`/`flyToPointCloud` return `false` with a reason. Never silently substitute the
  first cloud's CRS.
- **Multiple different CRSs** are not a camera problem: 31 either vertex-reprojects them into
  one scene frame (the required default, 31 §5.2) or rejects the layer. If a build still
  contains two unreprojected CRSs in one scene, the scene frame is that of the first
  georeferenced layer (31 §8 default) and the other layer is misplaced by its zone delta
  (≈455 km at 47°N); emit `camera_sync_degraded { reason: 'mixed-crs' }`. This is exactly the
  D5 failure mode, now visible instead of silent.
- `Viewer.getProjection()` (`viewer.ts:1548-1556`) is first-cloud-only and must not feed sync;
  keep it for the legacy GeoPackage path (`viewer.ts:2127-2129`).

The scene frame is read once at attach and on `scene_changed`; no per-frame lookup.

---

## 8. Roll, handedness, invariants

### 8.1 Roll

- `update()` reproduces roll on `cameraP`/`cameraO` through `up` + `lookAt`
  (`CesiumControls.ts:510-524`); keep that, but build `up` from the cached `CameraBasis`, not
  from a projected point 100 m away.
- Store `view.roll` so the round-trip can push it back; `syncToCesium` sends `roll: view.roll`
  instead of `0` (`CesiumControls.ts:578`).
- Presets that only know yaw/pitch (`setFrontView` etc., `viewer.ts:1486-1526`) set
  `roll = 0` explicitly. `zoomTo` rebuilds rotation from yaw/pitch only
  (`viewer.ts:1324-1329`), so it must keep the current roll when the target direction is
  unchanged and reset it otherwise.
- Euler ZXY remains the convention for the non-Cesium path (`viewer.ts:2713-2721`); the
  Cesium path uses `lookAt`, so no Euler reconstruction with roll is needed. Do not add a
  third Euler channel.

### 8.2 Handedness

Scene is right-handed, z-up by construction (`SpatialFrame.orientation`), and the cached
`CameraBasis` maps Cesium's ENU into that frame. If the scene frame's horizontal mapping flips
handedness relative to ENU (e.g. a south-up CRS), the `CrsDefinition.axisOrder`/orientation
must expose it; the controls then negate the east basis when building `dir`/`up` and the
heading. This is a `31` contract detail; the camera code must not guess it from the projection
matrix.

### 8.3 Invariants (assert in dev builds, unit-tested)

| ID | Invariant | ε | Justification |
|---|---|---|---|
| I1 | `|view.radius − |view.position − view.getPivot()||` | `≤ 1e-6 m` | pure double; ULP at 5.4e6 is 1.2e-9 m |
| I2 | after `update()`: `|view.position − previousEye|` for a static Cesium camera | `≤ 1e-3 m` | double math at UTM offset, 1 mm |
| I3 | round-trip `scene → geodetic → scene` (eye) | `≤ 1e-3 m` horizontal, `≤ 1e-3 m` vertical | `SpatialFrame` double; geoid sampling cached |
| I4 | round-trip `scene → Cesium → update()`: eye | `≤ 1e-3 m`; direction | `≤ 1e-8 rad` (~0.06 mm at 1 km) |
| I5 | pivot drift during a pure orbit (direction changes, `perp ≈ 0`) | `≤ 1e-3 m` | per §6.1 |
| I6 | orbit direction preserved across `update()` then `syncToCesium()` | `≤ 1e-8 rad` | project §6.2 is analytic inverse |
| I7 | zero allocation on the per-frame path | allocation counter delta = 0 | scratch buffers already exist |
| I8 | no proj4 call on the per-frame path | spy count = 0 | `CameraBasis` cached, refreshed per 1 km |
| I9 | no React render per camera frame | render count unchanged over 60 frames | no per-frame settings events (§10) |

Why 1 mm is meaningful and not arbitrary: float32 ULP at 5.4e6 is 0.64 m, so any design that
keeps raw world coordinates in float32 cannot claim millimetres; this system keeps scene math
in float64 and GPU uploads after offset cancellation (local vertex ULP ≤1e-4 m at 1 km), so
1 mm is the honest floor at UTM offsets and 1e-6 m is the honest floor for pure JS. Do **not**
weaken I1 to centimetres; that would hide a 10-30x radius bug, not a numerical one.

---

## 9. Migration order and dependencies

| Step | Change | Depends on `31` | Unblocks |
|---|---|---|---|
| 1 | Pivot state + §6.1/§6.2; delete `_syncedRadius/_syncedPose` | no | D1, D2, D8 (radius no longer altitude) |
| 2 | Inbound/outbound through `CoordinateTransform` + `SpatialFrame.toScene/toCrs`; vertical policy from `CrsDefinition.vertical` | **yes**: §4.1-§4.3 types, `Viewer.getSceneFrame` | D3 |
| 3 | Direction/up via cached `CameraBasis`; `roll` in `View` and reverse push | no (basis is camera-local); needs `CrsDefinition` for axis/flip | D6, D7 |
| 4 | `syncState` + `camera_sync_degraded` for local/unknown-vertical/mixed layers | **yes**: `LayerHandle.transformToScene`, `Viewer.getSceneFrame` | D5 |
| 5 | Compatibility shim: wrap legacy `CesiumProjection` in a `SpatialFrame` (identity vertical, affine horizontal); keep the public `setCesiumViewer(viewer, projection, lib, options)` signature working until 31 lands | no | protects consumers |
| 6 | `_resolveCesiumProjection` builds **both** directions from the same CRS (inverse proj4), no `toMap` passthrough (`viewer.ts:1820-1828`) | no | D3 (asymmetric push) |
| 7 | `flyToPointCloud` altitude = ground + fitted (§6.4) | step 2 | D4 |
| 8 | Remove per-frame `setMoveSpeed`; set FOV only on `|Δ| > 0.1°`; set move speed on control switch only | no | D8 |
| 9 | Overlay: memoize/compare projections structurally, or take a stable `projectionKey`; split `pointCloudUrls` content-compare | no | D9.1 |
| 10 | Push on non-animated Potree edits (explicit `syncCameraToCesium()` or a guarded `camera_changed` listener) | no | D9.2 |

Step 5 keeps the package compiling against today's `CesiumProjection` while 31 is in flight.
No step changes the public React props; `projection` becomes optional once the Viewer exposes
a scene frame from resolved layer metadata.

---

## 10. Performance constraints (hard)

- **Zero allocation per frame.** `computeCesiumCameraFrame` already uses caller scratch
  (`CesiumControls.ts:171-190`); keep that style for `dir`, `up`, `dEye`, `perp`, `basis`
  products. Assert with an allocation counter in dev (I7).
- **No proj4 per frame.** The `CameraBasis` is cached; refresh threshold 1 km or frame change.
  A fresh `proj4('EPSG:4326', crs)` per frame is forbidden (`viewer.ts:1820` creates one per
  attach today, which is fine).
- **No React render per camera frame.** Delete the per-frame `setMoveSpeed` dispatch
  (`CesiumControls.ts:529-530`); `SettingsPanel` listens to it
  (`SettingsPanel.tsx:33-41`). FOV is a resize-time property; dispatch only when the value
  changes by >0.1°. `camera_changed` stays a viewer event, not a store event
  (`viewer.ts:2740-2745`; toolbar already avoids it, `FloatingToolbar.tsx:549`).
- **No per-frame `Box3`/`Vector3` construction** in `flyToPointCloud`; scratch exists
  (`_scratchCenter`, `_boxSize`).

---

## 11. Test plan

### 11.1 Fixtures needed

1. `tests/browser/fixtures/camera-sync/anchored-500/` — synthetic single-node Potree 2.0
   cloud, 8 points, `metadata.boundingBox.min = [500000, 5400000, 500]`,
   `projection = "+proj=utm +zone=32 +datum=WGS84 +units=m"`, extent 100×100×20 m,
   `offset` for quantization set independently of the bbox min (proves the offset/restore
   distinction, research §1.4).
2. `.../anchored-500-zone33/` — same physical points, `+zone=33`, bbox easting shifted by the
   zone delta (≈455 518 m at 47°N; compute with proj4 in the test, never hardcode).
3. `.../local/` — no `metadata.projection`, model coordinates near the origin.
4. Optional orthometric variant — same geometry, metadata gains an explicit vertical policy
   hook; the test supplies N via the `SpatialFrame` stub (no geoid grid in CI).

Ground truth in tests comes from proj4 in the test process only; production code must not.

### 11.2 Unit (`tests/core/camera-sync.test.ts`)

- **U1 (D1):** fake Cesium camera at ellipsoidal height 500, looking down at a pivot 50 m
  away; after `update()`, `|radius − 50| ≤ 1e-6`. Current code yields 500.
- **U2 (D2):** `syncToCesium()` with radius 123 and pivot P; move the fake Cesium camera by
  1 mm three times; after each `update()` assert `|pivot − P| ≤ 1e-3` and
  `|radius − |eye−P|| ≤ 1e-6`. Replaces `camera-animation.test.ts:299-308`, which today
  asserts the opposite (radius snaps to height).
- **U3 (I5/I6):** rotate the fake camera 30° around P in 10 steps, calling
  `update(); syncToCesium()` each step; assert pivot drift ≤1e-3 m, direction delta ≤1e-8 rad.
- **U4 (D3):** `CrsDefinition.vertical.kind = 'orthometric'` with a stubbed geoid N=45;
  `syncToCesium` must send `hEll = H + 45`; inbound must subtract it. With
  `kind: 'unknown'`, `syncState === 'degraded'` and `syncToCesium` returns `false`.
- **U5 (D4):** `flyToPointCloud` on a bbox at 500 m elevation, 1×1 km; assert destination
  altitude `500 + 866` (±1e-6) and 8 corners inside NDC.
- **U6 (D5):** scene with an unplaced local layer → `syncState === 'local'` and both push
  functions return `false`; a scene whose layers resolve to different CRSs (bypassing 31's
  LayerManager) → `camera_sync_degraded { reason: 'mixed-crs' }` fires once.
- **U7 (D6):** roll 30° round-trip: `view.roll` equals input within 1e-6 rad, `setView`
  receives it.
- **U8 (perf, I7/I8):** spy on proj4 factory and allocation counter over 60 `update()` calls
  with a moving fake camera; both deltas are 0.
- **U9 (I1):** property loop over random eye/direction/radius; invariant holds after
  `update(); syncToCesium(); update()`.

### 11.3 Browser (`tests/browser/camera-sync-georef.spec.ts`, real Cesium 1.127)

Reuse the routing setup from `camera-cesium.spec.ts:130-160`. Add to the fixture
(`camera-cesium-main.js`) APIs: `orbitAroundPivot(deg, steps)`, `roundTrip(viewPose)`,
`settingsRenderCount()`, `syncState()`.

- **B1 (D1):** centred cloud at 500 m; place the Cesium camera 50 m above it looking down;
  `view.radius` ≈ 50 and `|position − bboxTop|` ≈ 50. Current fixture assertion at
  `camera-cesium.spec.ts:357-358` (`radius ≈ 30` for a 100 m look distance) must be replaced,
  not kept.
- **B2 (D2):** `fitToScreen()`; then `orbitAroundPivot(30°, 10)`; assert the Potree pivot
  moves <1 mm and the radius equals the eye→pivot distance every frame.
- **B3 (D3):** orthometric scene frame with a stubbed geoid; assert
  `cesiumViewer.camera.positionCartographic.height == H + N` after `syncToCesium`, and after
  re-`update()` the CRS-side height round-trips to `H` within 1 mm.
- **B4 (I4):** set a Potree pose, `syncToCesium`, read `camera.positionWC` and orientation,
  `update`, compare eye (1 mm) and direction (1e-8 rad).
- **B5 (D5):** load the zone-32 and zone-33 fixtures into one viewer. If the LayerManager
  reprojects/places them, assert both clouds are camera-consistent within 1 mm. If it refuses,
  assert the typed `TransformError`. If neither happens (bypass), assert
  `syncState === 'degraded'` and one `camera_sync_degraded` event, and that the misplaced
  cloud is off by the proj4-computed zone delta (~455 km), not a small error.
- **B6 (D6):** `camera.setView` with `roll = 30°`; `update`; assert rendered `cameraP` up
  matches; then `fitToScreen`; assert `view.roll === 0` (the documented reset) and
  `syncToCesium` sends 0.
- **B7 (D8):** after 60 frames of smooth Cesium altitude change, `move_speed_changed` count
  is 0 and the settings render count is unchanged.
- **B8 (D9.1):** rerender the overlay with a structurally equal projection object; assert the
  same `Viewer` instance and no `pointcloud_added` replay.

### 11.4 What not to test

- Pixel acceptance or GPU readback (SwiftShader and Cesium's render loop are disabled in the
  fixture for the reason in `tests/browser/camera-cesium-main.js:201-204`); assert
  NDC/frustum and camera state instead.
- `flyToPointCloud` in a browser: there is no internal caller; U5 covers the altitude/fit math.

---

## 12. Prioritized fix list

| Priority | Items | Why |
|---|---|---|
| **P0** | 1 (pivot radius), 2 (frame/vertical chain), 4 (local/mixed status), 6 (symmetric projection) | Wrong camera model and wrong georeference for real datasets; user-visible and silent |
| **P1** | 7 (`flyToPointCloud` altitude), 8 (event churn), 9 (overlay re-creation), 10 (non-animated push) | Visible/perf regressions, but narrower triggers |
| **P2** | 3 (roll round-trip) | Only visible with programmatic roll or oblique features |
| **P3** | near-nadir yaw damping (D7) | Cosmetic jitter; fix by using the `CameraBasis` (step 3) and a 0.05 rad deadband near vertical |

### Acceptance gate

A change is done when U1-U9 and B1-B8 pass, the existing `camera-animation.test.ts`
`CesiumControls ownership` cases are updated to the pivot invariants (not deleted), and
`tests/browser/camera-cesium.spec.ts` no longer asserts a radius derived from height.
`npx tsc --noEmit` must stay clean.

---

## 13. Risks / open points

- **Cesium pan vs dolly discrimination** relies on `|perp|` of a single frame; a compound
  gesture (drag + zoom) within one frame classifies by its larger component. Acceptable:
  the error is bounded by that frame's movement, and the radius invariant is unaffected.
- **Pivot semantics when Cesium orbits the globe.** The pivot stays geographically fixed while
  the eye flies around the planet; the radius grows. This is intentional (the anchor is a
  place, not a screen point), but tools that expect a screen-centred pivot need a re-anchor
  action. Expose `viewer.setCameraPivot(scenePoint)` for tool use; do not auto-re-anchor per
  frame (that is the D2 snap in new clothes).
- **Basis refresh threshold.** 1 km keeps the affine ENU→scene basis within sub-mm for UTM
  (projection distortion over 1 km is ~1e-5 m); if 31 exposes an exact Jacobian, use it and
  drop the cache.
- **Geoid availability.** Without a geoid grid the vertical kind must be `'unknown'`, not
  `'ellipsoidal'` (31 §6); 32 then reports `syncState = 'degraded'` and D3 remains a
  configuration error, not a silent one.
- **`local` scenes** lose sync by design; document that a local scene must supply an explicit
  scene CRS (or placement) to attach Cesium, and that `syncToCesium` returning `false` is not
  a bug.
