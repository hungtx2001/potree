# Measurement tools functional/mathematical audit

Repo: `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, HEAD `914f74b2`.
Mode: read-only. Only this file was written in the repo. Throwaway harnesses live in `/tmp/maudit/`.

Coordinate space for every formula below is **world space**: `PointCloudOctree.pick()` applies `pc.matrixWorld` to the stored position before returning it (`src/core/octree/PointCloudOctree.ts:886-893`), so translated/offset clouds enter the measurement tools already transformed. Formatting converts units only at label time (`Measure.update`, `MeasuringTool.update`).

## Tool / formula matrix

| Tool | UI entry | Engine path | Formula and coordinate space | Independent check | Result | Evidence |
|---|---|---|---|---|---|---|
| Point | `MEASUREMENT_OPTIONS.point` (`src/react/FloatingToolbar.tsx:218`), `MeasurementPanel.startPoint`; no vanilla action | `MeasuringTool.startInsertion` `maxMarkers:1` branch (`src/core/tools/MeasuringTool.ts:238-273`) → `Measure.addMarker`/`update` | One world-space marker. Coordinate label: raw x/y, z multiplied by `lengthUnitDisplay.unitspermeter / lengthUnit.unitspermeter`, all `toFixed(3)` (`Measure.ts:602-618`) | Marker at `(1.23456,2.34567,3.45678)` with `showCoordinates`; label contains `1.235`, `2.346`, `3.457` | PASS | `/tmp/maudit/audit.ts`; existing `tests/core/measure.test.ts` |
| Distance | React `distance` (`FloatingToolbar.tsx:219`, unbounded); vanilla `measure-distance` (`src/viewer/ui/FloatingToolbar.ts:166-172`, `maxMarkers:2`); `MeasurementPanel.startDistance` | `Measure.getTotalDistance` (`Measure.ts:555-574`), `MeasurementEngine.computeDistance` (`MeasurementEngine.ts:43-70`) | Sum of 3D Euclidean distances between consecutive world positions; appends closing segment when `closed`; label converts by `display.unitspermeter / unit.unitspermeter`. Engine also reports first→last horizontal/vertical | 3-4-5 2D = 5; 3-4-0→3-4-12 segments 5+12 = 17; open/closed 10-square = 30/40; `(500000,500000,0)`→`(500003,500004,0)` = 5; duplicate points = 0 | PASS (math) / FAIL (vanilla UI, D4) | `/tmp/maudit/audit.ts`, `/tmp/maudit/extra.ts` |
| Area | React `area` (`FloatingToolbar.tsx:220`); `MeasurementPanel.startArea`; no vanilla action | `Measure.getArea` (`Measure.ts:501-532`, triangle-fan cross sum), `MeasurementEngine.computeArea` (`MeasurementEngine.ts:78-106`, Newell) | Area of the 3D polygon from the vector sum of triangle-fan cross products around point 0, magnitude / 2. This is the 3D area, **not** an x/y projection; algebraically identical to Newell for any closed polygon. Perimeter via `getTotalDistance` with `closed:true` | 10×10 square = 100; triangle (0,0,0),(4,0,0),(0,3,0) = 6; tilted 10×10 on y=z plane = 100√2; non-planar quad = √12500 (fan = Newell); collinear = 0; <3 points = 0; 10×10 square offset to (500000,500000) = 100 | PASS | `/tmp/maudit/audit.ts`, `/tmp/maudit/extra.ts` |
| Circle | React `circle` (`FloatingToolbar.tsx:221`, `maxMarkers:3`); no vanilla action; not in `MeasurementPanel` | `Utils.computeCircleCenter` (`src/core/utils/Utils.ts:720-737`) → `Utils.lineToLineIntersection` (`Utils.ts:693-718`); `Measure.update` circle block (`Measure.ts:719-756`) | Circumcenter of A,B,C: intersect the perpendicular bisectors of AB and AC in the triangle’s world-space plane (`N = AC × AB`). Radius = `center.distanceTo(A)`; circle/radius line positioned at that center. Valid only for non-collinear, distinct points | Right triangle (3,0,0),(0,4,0),(0,0,0): center `(1.5,2,0)`, radius `2.500`; independent 2D circumcenter agrees; triangle (0,0,0),(2,0,0),(1,1,0): center `(1,0,0)`; offset to (500000,500000): center `(500001.5,500002)`, radius `2.500`; collinear and duplicate input: **center NaN, label `0.000`** | FAIL (degenerate input, D1); valid inputs PASS | `/tmp/maudit/audit.ts` (`circle-collinear-*`, `circle-duplicate-*`, `circle-near-collinear-*` FAIL) |
| Height | React `height` (`FloatingToolbar.tsx:222`, `maxMarkers:2`); `MeasurementPanel.startHeight`; no vanilla action | `Measure.update` height block (`Measure.ts:683-717`); guide line distances adjusted in `MeasuringTool.update` (`MeasuringTool.ts:350-418`) | Δz only: `max(z) - min(z)` over all points, in world/display z. Vertical guide drawn at the highest point’s x/y; horizontal distance is not part of the value | (0,0,100)→(5,5,105) = `5.00`; reversed order = `5.00`; equal z = `0.00`; 1 point returns before height update | PASS (math) / FAIL (completion event, D2) | `/tmp/maudit/audit.ts`; `/tmp/maudit/lifecycle.ts` |
| Angle | React `angle` (`FloatingToolbar.tsx:223`, closed, `maxMarkers:3`); `MeasurementPanel.startAngle`; no vanilla action | `Measure.getAngleBetweenLines`/`getAngle` (`Measure.ts:576-597`), `MeasurementEngine.computeAngle` (`MeasurementEngine.ts:108-131`) | Angle at a vertex between rays BA and BC: `acos(dot(BA,BC) / (len(BA)·len(BC)))`, 0…π, rendered in degrees. Label shown at every vertex when `closed` and ≥3 points | 90° → π/2; 45° → π/4; 180° → π; duplicate vertex → 0 (denominator guard); engine 90/45°. Triangle from lifecycle: angles 64.654°, 78.111°, 37.235° = 180.000° | PASS (math) / FAIL (completion event, D2) | `/tmp/maudit/audit.ts`; `/tmp/maudit/lifecycle.ts` |
| Azimuth | React `azimuth` (`FloatingToolbar.tsx:224`, `maxMarkers:2`); no vanilla action; not in `MeasurementPanel` | `Utils.computeAzimuth` (`Utils.ts:759-784`), `getNorthVec` (`Utils.ts:739-757`), `updateAzimuth` (`MeasuringTool.ts:9-107`) | Clockwise angle from true north: in world XY, `atan2(Δx, Δy)`; with a projection, transform both points to lon/lat and use the same formula. Negative values get `+360°`; the north reference vector is computed from the projection when present | N = 0°, E = 90°, S = 180°, W = 270°, NE = 45°, NW = 315°; offset point `(500000,5538630)` north = 0; EPSG:32632 north ≈ 0°, grid east ≈ 90.00034°; **zero-length input returns 90° (π/2)** | FAIL (zero-length, D5); quadrants PASS | `/tmp/maudit/audit.ts` (`azimuth-degenerate-zero` FAIL); `tests/core/gis-crs-cesium.test.ts` |

## Activation, completion, cancellation matrix

`Measure` objects are `THREE.Object3D` instances named `Measure_<counter>` (or the tool `args.name`), added to `viewer.scene.measurements` and the tool’s own overlay scene. Flags persisted/restored by `SaveProject.ts` / `LoadProject.ts`: `showDistances`, `showCoordinates`, `showArea`, `closed`, `showAngles`, `showHeight`, `showCircle`, `showAzimuth`, `showEdges`, plus points.

| Tool | Activation / options | UI-required committed points | Completion observed at `insertion_ended` | Cancel / Escape cleanup | Result |
|---|---|---|---|---|---|
| Point | `maxMarkers:1`, `closed:true`, `showCoordinates:true` | 1 | Left click fires `insertion_ended` with `complete:true`; the initial marker is the measured point | Right click / programmatic cancel calls `scene.removeMeasurement` in `MeasuringTool.ts:241-256`; Escape not wired (D3) | PASS (lifecycle) / FAIL (Escape) |
| Distance (React) | `showDistances:true`, `closed:false`, unbounded | 2 minimum | Right click removes the in-progress preview marker, then `complete:true` when ≥2 committed points | React `startTool` listens to `insertion_ended` and removes incomplete measurements (`FloatingToolbar.tsx:307-318`); Escape not wired | PASS (React) / FAIL (Escape) |
| Distance (vanilla) | `showDistances:true`, `closed:false`, **`maxMarkers:2`** | 2, cannot add a third | `insertion_ended` already fires at click 1 with `[A,A]`; the second point arrives through the post-completion drag and the second click only drops it. The polyline cannot be extended | No `insertion_ended` listener; MeasuringTool does not remove on cancel → partial measurement stays in `scene.measurements` | FAIL (D4, D2) |
| Area | `showDistances:true`, `showArea:true`, `closed:true`, unbounded | 3 | 3 committed vertices + right-click removal of the preview → `complete:true`; 4 vertices verified `area=100`, `perimeter=40` | React removes incomplete measurements; vanilla/MeasurementPanel have no tracking → leftover partial measurement on right-click/Escape | PASS (completion) / FAIL (cleanup) |
| Circle | `showCircle:true`, `closed:false`, `maxMarkers:3` | 3 | **After the 2nd click** the tool reports `complete:true` with points `[A,B,B]`, center NaN, radius label `0.000`. The third point is only supplied by drag events that continue after completion; a third click just ends the drag | MeasuringTool cancel keeps the preview marker (`removeLastMarker` false for `maxMarkers:3`); React removes only if <3 points | FAIL (D2, D1) |
| Height | `showHeight:true`, `closed:false`, `maxMarkers:2` | 2 | **After the 1st click** reports `complete:true` with `[A,A]`; the second point is only placed by post-completion dragging. If the measurement is consumed at the event, height is 0.00 | Same preview retention; React keeps it because length is 2; vanilla has no listener | FAIL (D2) |
| Angle | `showAngles:true`, `closed:true`, `maxMarkers:3` | 3 | **After the 2nd click** reports `complete:true` with `[A,B,B]` and **no visible angle labels**; post-completion dragging to C produces the three angles (64.7°, 78.1°, 37.2°) | Same as circle | FAIL (D2) |
| Azimuth | `showAzimuth:true`, `closed:false`, `maxMarkers:2` | 2 | **After the 1st click** reports `complete:true` with `[A,A]` (zero length). Post-completion dragging to B produces a valid azimuth; the event payload is degenerate | Same as height; additionally hits D5 for the zero-length pair | FAIL (D2, D5) |
| All | Escape key | — | — | React `onKeyDown` only clears toolbar group/button state (`FloatingToolbar.tsx:567-577`); no `cancelInsertions` call. No Escape handler exists in `src/viewer` or `InputHandler` (its keydown handles only Delete). The canvas mouseup listener and drag remain active | FAIL (D3) |

`insertion_ended.complete` is computed as `points.length >= required` after the preview-add (`MeasuringTool.ts:226-232`), so for constrained tools it counts the uncommitted preview marker.

## Object type / flags

- `Measure extends THREE.Object3D` (`Measure.ts:219`), one overlay line/label group per point; markers dispatch `marker_added`, `marker_moved`, `marker_removed`, `marker_dropped`.
- Tool flags come from `startInsertion` (`MeasuringTool.ts:178-188`). The React option table does not pass `showEdges:false` for Circle/Azimuth, unlike upstream Potree’s sidebar, so those tools draw the connecting polygon edges in addition to their dedicated glyphs. Visual parity difference, not a math error.
- `maxMarkers` is `Infinity` when omitted (`MeasuringTool.ts:187`), which JSON-serializes as `null`.

## Defect list

### D1 — Circle with collinear or duplicated points produces NaN geometry and a fabricated 0.000 radius

- **Severity:** Medium.
- **Where:** `src/core/utils/Utils.ts:720-737` (`computeCircleCenter`), `Utils.ts:693-718` (`lineToLineIntersection`), `src/core/tools/Measure.ts:734-755`.
- **Root cause:** `AC × AB` is zero for collinear/duplicate A,B,C. `normalize()` yields `(0,0,0)`, both bisector directions become zero, and `lineToLineIntersection` divides by `d(1,0,1,0) = 0` (`0/0 → NaN`). `Measure.update` only repairs `radius` (`NaN → 0`, line 736); it still copies the NaN center into `circleCenter`, `circleRadiusLine`, and `circleLine` and prints `0.000`.
- **Repro:** `A=(0,0,0), B=(1,0,0), C=(2,0,0)`, `showCircle=true`, `update()`. Duplicate `A=B=(1,1,1), C=(2,2,2)` and near-collinear `C=(2,1e-9,0)` behave the same.
- **Expected:** degenerate circle rejected (circle hidden, radius label hidden, no NaN transforms). **Actual:** NaN center/scale, radius `0.000`, Three.js emits `computeBoundingSphere(): Computed radius is NaN`.
- **Minimal fix:** in `computeCircleCenter`, return `null` when `AC.cross(AB).lengthSq() < eps` (or guard the denominator in `lineToLineIntersection`). In `Measure.update`, if the center is null/not finite, hide `circleLine`, `circleRadiusLine`, `circleCenter`, `circleRadiusLabel` and skip the block; do not substitute radius 0.

### D2 — Constrained tools complete one click early and keep dragging the last marker after completion

- **Severity:** Medium.
- **Where:** `src/core/tools/MeasuringTool.ts:192-212` (`removeLastMarker: measure.maxMarkers > 3`; `points.length >= maxMarkers`; unconditional `startDragging`) and `MeasuringTool.ts:214-233`.
- **Root cause:** each left click appends a clone of the current preview, so the count includes an uncommitted marker. `>= maxMarkers` therefore fires when there are only `maxMarkers - 1` committed points; `removeLastMarker` is false for 2/3, so the duplicate preview stays. `startDragging` is then called even after `cancel.callback()` ended the insertion, leaving the last marker following the cursor.
- **Repro (simulated exact DOM/input order, `/tmp/maudit/lifecycle.ts`):**
  - Height `maxMarkers:2`: drag to A, click → `insertion_ended {complete:true, points:[[2,0,0],[2,0,0]]}`; drag to B still mutates point 2.
  - Circle `maxMarkers:3`: click 1 → `[A,A]`; drag B, click 2 → `insertion_ended {complete:true, points:[A,B,B]}`, center NaN, label `0.000`; drag to C produces the valid circle. A consumer that stops at the event sees a degenerate circle.
  - Angle: same point sequence, event has zero visible angle labels; angles only appear after post-completion drag.
  - Azimuth: event has `[A,A]`, i.e. radius 0 and the D5 90° result.
- **Expected:** completion only after the required number of committed, distinct points, with no active drag afterward. **Actual:** premature completion and post-completion mutation.
- **Minimal fix:** change the completion condition to `measure.points.length > measure.maxMarkers`; set `removeLastMarker: measure.maxMarkers > 1` (Infinity and 2/3 all remove the preview); call `startDragging` only when `!ended`. Then height/circle/angle/azimuth end on the correct click with exactly their maxMarkers points.

### D3 — Escape does not cancel an active measurement in the React or vanilla UI

- **Severity:** Medium.
- **Where:** `src/react/FloatingToolbar.tsx:567-577`; no Escape handling in `src/viewer/viewer.ts` or `src/core/navigation/InputHandler.ts:270-286`.
- **Root cause:** the only global Escape handler clears `openGroup`/`activeTool` state; it never dispatches `cancel_insertions` or calls `cancelInsertions(viewer)`. `MeasuringTool` only listens for `cancel_insertions` (`MeasuringTool.ts:235, 272`), so the insertion callback and drag stay alive after Escape.
- **Repro:** start any measurement, move the cursor, press Escape, then click in the canvas. Expected: same cleanup as right click (preview removed, incomplete measurement removed by React tracking). Actual: toolbar highlight clears, but the mouseup listener remains registered, so the next click still commits a marker; the measurement is left in the scene.
- **Minimal fix:** inside the Escape handler call `cancelInsertions(viewer)` after clearing local state (add `viewer` to the effect dependencies). Add an equivalent Escape listener in the vanilla toolbar/viewer that dispatches `cancel_insertions`.

### D4 — Vanilla Measure Distance is capped at two points and leaks cancelled measurements

- **Severity:** Low–Medium (UI parity and cleanup; math unaffected).
- **Where:** `src/viewer/ui/FloatingToolbar.ts:166-172` (`maxMarkers:2`), `src/core/tools/MeasuringTool.ts:214-233` (cancel never removes the `Measure` from the viewer scene).
- **Root cause:** React and `MeasurementPanel` start distance with `maxMarkers` omitted (unbounded polyline, matching upstream). The vanilla action caps it at 2, so a third click only drops the residual drag. Separately, for `maxMarkers > 1` the cancel callback only removes a preview marker; it never calls `viewer.scene.removeMeasurement`. React compensates in `cleanupInsertions`, but the vanilla toolbar registers no `insertion_ended` listener.
- **Repro:** vanilla `measure-distance`, click P1, click P2 → auto-complete, no P3. Right-click before any committed point → `scene.measurements.length === 1`, `points.length === 0` (Infinity) or `1` (maxMarkers 2); `/tmp/maudit/lifecycle.ts` shows the same for area/circle/height/angle/azimuth.
- **Expected:** unbounded distance and no partial measurement left on cancel. **Actual:** two-point cap and leftover empty/single-point measurement.
- **Minimal fix:** remove `maxMarkers:2` from the vanilla distance action; in `cancel.callback`, after computing `required`, remove `measure` from the viewer scene when `measure.points.length < required` (keep React’s guard, which is idempotent).

### D5 — Zero-length azimuth returns 90°

- **Severity:** Low.
- **Where:** `src/core/utils/Utils.ts:773-783` (both projected and world branches).
- **Root cause:** for `p2 - p1 = (0,0)`, `atan2(0,0) = 0`, so `azimuth = 0 - π/2`, then `-azimuth = +π/2`. `updateAzimuth` converts that to `90.00°`.
- **Repro:** `Utils.computeAzimuth(V(1,1,1), V(1,1,1))` → `π/2` (90°).
- **Expected:** undefined/NaN (or an explicit 0 policy) for a zero-length direction, and the azimuth label hidden. **Actual:** due-east 90°.
- **Minimal fix:** after computing `dir`, if `dir[0] === 0 && dir[1] === 0`, return `NaN` (and have `updateAzimuth` skip non-finite values), or return 0 consistently with `getAngleBetweenLines`’ zero-length guard.

### D6 — `startInsertion()` default `showDistances` is `undefined`, not `true`

- **Severity:** Low.
- **Where:** `src/core/tools/MeasuringTool.ts:178`.
- **Root cause:** `(args.showDistances === null) ? true : args.showDistances` checks only explicit `null`; omission passes `undefined`, which overwrites the `Measure` constructor’s `true` default and hides all edge labels.
- **Repro:** `new MeasuringTool(viewer).startInsertion()` → `measure.showDistances === undefined` (`/tmp/maudit/defaults.ts` output contains `showEdges:true, closed:false` and omits `showDistances`).
- **Expected:** default distance labels on, matching the `Measure._showDistances = true` constructor default. **Actual:** undefined/falsy.
- **Minimal fix:** `measure.showDistances = args.showDistances ?? true;`.

## Other observations

- `MeasurementPanel` starts distance/height/angle/area/point directly (`src/react/MeasurementPanel.tsx:20-85`) without `trackPendingInsertion`; right-click/Escape leaves an incomplete measurement in the scene except for Point, which removes itself. It is exported from `src/react/index.ts` but not referenced elsewhere in `src`, so this path is currently not mounted by the app.
- React Circle/Azimuth options omit `showEdges:false` that upstream Potree passes; they render connecting edges plus the circle/azimuth guides. Cosmetic parity only.
- `MeasurementEngine.computeArea`’s comment says fan and Newell are equivalent “for planar polygons”; algebraically they are identical for any closed polygon (verified on the non-planar quad: √12500 both). No numeric defect.
- Height with only one point returns before the height block (`Measure.ts:599-605`), so the label stays at its default hidden state; the UI requires two points and the constrained lifecycle supplies a second through post-completion dragging (D2).

## Commands run and outputs

All throwaway harnesses are outside the repo. This audit changed only this file; unrelated working-tree changes by other agents were present before and during the run.

```text
$ npx vitest run tests/core/measure.test.ts tests/core/gis-crs-cesium.test.ts tests/react/cleanup-insertions.test.ts tests/react/floating-toolbar-vanilla.test.ts
 ✓ tests/core/gis-crs-cesium.test.ts (17 tests) 41ms
 ✓ tests/core/measure.test.ts (25 tests) 138ms
 ✓ tests/react/floating-toolbar-vanilla.test.ts (2 tests) 195ms
 ✓ tests/react/cleanup-insertions.test.ts (8 tests) 9ms
 Test Files  4 passed (4)
      Tests  52 passed (52)

$ npx tsc --noEmit
(exit 0, no output)
```

```text
$ npx vite-node /tmp/maudit/audit.ts
FAIL	circle-collinear-center-finite	expected=true	actual=false
FAIL	circle-collinear-label	expected="NOT 0.000"	actual="0.000"
FAIL	circle-duplicate-center-finite	expected=true	actual=false
FAIL	azimuth-degenerate-zero	expected=0	actual=1.5707963267948966
FAIL	circle-near-collinear-finite	expected=true	actual=false
SUMMARY pass=78 fail=5 total=83
```

All distance/area/angle/height/circle-valid/azimuth-quadrant/limit checks pass, including 500 000-offset inputs. The five failures are defects D1 and D5.

```text
$ npx vite-node /tmp/maudit/lifecycle.ts
height-after-click1	{"points":[[2,0,0],[2,0,0]],"events":[{"complete":true,"points":[[2,0,0],[2,0,0]]...}]}
height-after-drag2	{"points":[[2,0,0],[0,3,0]],"events":[{"complete":true,...}]}
circle-after-click2	{"points":[[2,0,0],[0,3,0],[0,3,0]],"events":[{"complete":true,...}],"center":[null,null,null],"label":"0.000"}
circle-after-drag3	{"points":[[2,0,0],[0,3,0],[5,5,0]],"center":[2.973684210526315,2.8157894736842106,0],"label":"2.979"}
angle-after-click2	{"points":[[2,0,0],[0,3,0],[0,3,0]],"events":[{"complete":true,...}],"visibleAngles":[]}
angle-after-drag3	{"points":[[2,0,0],[0,3,0],[5,5,0]],"visibleAngles":["64.7°","78.1°","37.2°"],"angles":[64.654,78.111,37.235]}
azimuth-after-click1	{"points":[[2,0,0],[2,0,0]],"events":[{"complete":true,...}]}
azimuth-after-drag2	{"points":[[2,0,0],[5,5,0]],...}
cancel-distance	{"sceneMeasurements":1,"points":[[2,0,0]],"events":[{"complete":false,...}],"listeners":0}
cancel-area	{"sceneMeasurements":1,"points":[],...}
cancel-circle	{"sceneMeasurements":1,"points":[[2,0,0]],...}
cancel-height	{"sceneMeasurements":1,"points":[[2,0,0]],...}
cancel-angle	{"sceneMeasurements":1,"points":[[2,0,0]],...}
cancel-azimuth	{"sceneMeasurements":1,"points":[[2,0,0]],...}
cancel-point	{"sceneMeasurements":0,"points":[],"events":[{"complete":false}],"listeners":0}
```

```text
$ npx vite-node /tmp/maudit/extra.ts (excerpt)
area-final {"points":[[0,0,0],[10,0,0],[10,10,0],[0,10,0]],"area":100,"perimeter":40,"label":"100.0 ²","events":[true]}
distance-final {"points":[[0,0,0],[3,4,0],[3,4,12]],"total":17,"labels":["5.00 ","12.00 ","13.00 "],"events":[true]}
```

```text
$ npx vite-node /tmp/maudit/defaults.ts
{"showEdges":true,"closed":false,"maxMarkers":null}
```

`maxMarkers:null` is `Infinity` after JSON serialization; `showDistances` is absent because it is `undefined` (D6).
