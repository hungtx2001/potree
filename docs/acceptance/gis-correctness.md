# GIS and mathematical correctness acceptance

Date: 2026-12-13
Target: Potree2, `/home/ubuntu/dev/potree`, commit `dc7dae30` plus local work.
Scope: independent acceptance of distance, horizontal distance, height, angle, area, volume,
profile extraction/rotation, point picking, clipping geometry, bounding boxes, scale/offset,
large world coordinates, floating origin, CRS conversion (WGS84/UTM/EPSG), vertical datum,
Cesium synchronization, and DXF/LAS/CSV/GeoJSON exporters.

Verification commands (run after the last edit):

```sh
npx vitest run                 # 31 files, 203 tests passed
npm run typecheck              # passed
npm run lint                   # passed; 3 pre-existing warnings in unrelated files
```

Fixtures are known-value inputs and independent parsers/reference formulas. File creation and
schema acceptance alone are not treated as proof: every numeric output is compared with an
independent expected value.

## Distance, horizontal distance, height

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 1 | 3D polyline distance | `(0,0,0) -> (3,4,0) -> (3,4,12)` | total 17, segments [5,12], horizontal 5, vertical 12 | exact | `1e-12` | Pythagorean sums on each segment and on first/last XY projection | PASS |
| 2 | Open / closed path length | `10x10` open square, then closed | 30 / 40 | exact | `1e-12` | Sum of four/five `Vector3.distanceTo` values | PASS |
| 3 | Height readout | markers at z 0, 20, 10 | `20.00` | `20.00` | exact string | `max(z) - min(z)` | PASS |
| 4 | Display-unit conversion | 10 m segment, 1 m = 3.280839895 ft | `32.81 ft` | `32.81 ft` | exact string | `distance / unitsPerMetre * displayUnitsPerMetre` | PASS |

## Angle, area, volume

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 5 | Angle at vertex | `(1,0,0)-(0,0,0)-(0,1,0)` | 90° | 90° | `1e-10` | `acos(unit(BA)·unit(BC))` | PASS |
| 6 | Straight / coincident rays | 180° / 0° | 180° / 0° | exact | `1e-12` | Same dot-product formula | PASS |
| 7 | Degenerate angle | zero-length BA | 0° | 0° (was 90° before fix D7) | exact | Zero-length ray is undefined; measured engine now matches `Measure.getAngleBetweenLines()` | PASS |
| 8 | 3D polygon area | flat 10x10, y=z parallelogram, twisted quad | 100, `100√2`, `√12500` | exact | `1e-10` | Triangle-fan cross products / Newell normal | PASS |
| 9 | Perimeter | closed 10x10 square | 40 | exact | `1e-12` | Sum of edge lengths | PASS |
| 10 | Perpendicular distance | `(0,0,0)->(3,4,5)`, normal `(0,0,1)` and 45° normal | 5 and `7·√½` | exact | `1e-12` | `|(P1-P0)·n|` | PASS |
| 11 | Box volume | scale `(2,3,4)`, then negative axes | 24 | 24 | exact | `|x·y·z|` | PASS |
| 12 | Sphere volume | scale `(1,2,3)` | `(4/3)π·6 = 25.132741` | same | `1e-12` | Ellipsoid volume formula | PASS |
| 13 | Area with display units | 100 m², display ft | `1,076.4 ft²` | `1,076.4 ft²` | exact string | `100 · 3.280839895²` | PASS |

## Profile extraction, rotation and step

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 14 | Segment count/length | polyline `(0,0,10)->(10,0,10)->(10,10,10)` | two segments, length 10 each | exact | `1e-12` | Ground-plane distance between consecutive markers | PASS |
| 15 | Cut-plane normal/orientation | first segment `+X` | normal `(0,-1,0)`, signed distance `-1` at `y=+1` | exact | `1e-12` | `side × up`, `Plane.setFromNormalAndCoplanarPoint` | PASS |
| 16 | Segment window + mileage | second segment `(10,0)->(10,10)`, width 2, local point `(10.5,5,1)`, previous mileage 10 | accepted, mileage 15 | mileage 15 | `1e-12` | `|cutPlane distance| < width/2`, `|halfPlane distance| < length/2`, `dot(local, dir) + previous` | PASS |
| 17 | Attribute copy | accepted point intensity 11 | intensity buffer `[11]` | `[11]` | exact | Per-attribute index filtering | PASS |
| 18 | Profile strip rotation | segment `(0,0,5)->(10,0,5)`, width 2 | center `(5,0,5)`, local +X → world +X, local +Z (width) → world -Y | exact | `1e-12` | `Object3D.lookAt` with up `(0,0,1)` and target `(dy,-dx,0)` | PASS |
| 19 | Profile step / hierarchy traversal | code inspection of `ProfileRequest.updateGenerator` (`level % hierarchyStepSize`, `maxDepth`) | max-depth and step gates present | present; no independent end-to-end numeric harness because streaming requires workers | — | Level traversal is LOD control, not a coordinate transform | PASS (inspection) |

## Point picking

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 20 | Ray/node prefilter | ray through node A, misses B; tree translated +1000 m | only A | only A | exact | World bounding sphere = local sphere + `matrixWorld`; `Ray.intersectsSphere` | PASS |
| 21 | Deepest-node descent | point inside child `[0,2]^3` of root `[0,4]^3` | child; point outside child → root | child / root | exact | AABB containment in object space | PASS |
| 22 | Pixel readback picking | GPU scissor/readPixels path | not headless-testable | exercised only in browser suite | — | Requires WebGL context | NOT RUN (no GPU in this audit) |

## Clipping geometry and volumes

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 23 | Box-volume raycast | box center `(5,0,0)`, scale 2, ray from `(5,-10,0)` +Y | distance 9, hit `(5,-1,0)` | 9 / `(5,-1,0)` | `1e-12` | Inverse object matrix applied by `Mesh.raycast` | PASS |
| 24 | Clip offset local axes | rotate local Z 90°, offset local X +1 `clipOffset=0.001` | position `(0,+0.001,0)` | `(0,0.001,0)` | `1e-12` | Rotated local basis `localX = worldQuat·(1,0,0)` | PASS |
| 25 | Clip offset global axis | offset global X +1 | `x += 0.001` | `1e-3` | `1e-12` | Direct world-axis translation | PASS |
| 26 | Polygon clip matrices | perspective camera at `(1,2,3)` looking at origin | `view = inverse(matrixWorld)`, `proj = camera.projectionMatrix` | matched | `1e-12` matrix elements | Matrix inverse and projection copy | PASS |

## Bounding boxes

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 27 | Octant split | AABB `(0,0,0)-(4,6,8)` | 8 octants `2x3x4`, volumes sum to parent | exact | `1e-12` | `createChildAABB` half-extent split | PASS |
| 28 | Transformed AABB | unit box, rotate Z 90° + translate `(10,20,0)` | min `(9,20,0)`, max `(10,21,1)` | exact | exact | Rotate all eight corners, then `Box3.setFromPoints` | PASS |
| 29 | Point cloud bounds | POC `boundingBox` 500000..500004 | local min 0, local max 4, offset 500000 | exact | exact | `min` subtracted from both bounds, stored as `offset` | PASS |
| 30 | COPC bounds | COPC cube 500000..500010 | absolute min 500000, offset `(0,0,0)` | exact | exact | `BaseGeometry` leaves `offset` at zero | PASS (documents limitation L2) |

## Scale/offset, large world coordinates, floating origin

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 31 | LAS header parsing | fixture `r0.las`, 5020 points, format 2 | offset 227, record 26, count 5020 | exact | exact | LAS 1.2 header offsets 96/104/105/107 | PASS |
| 32 | Large-offset LAS decode | int `(12345,23456,34567)`, scale 0.001, offset `(500000,5000000,100)`, mins same | local `(12.345,23.456,34.567)` | within `5e-6` | `1e-5` | `int·scale + offset - mins` in float64, stored float32 | PASS |
| 33 | POC floating origin | `lx=500000`, `ly=5000000`, `lz=100` | local bounds 0..4, offset `(500000,5000000,100)`, child max `(2,2,2)` | exact | exact | `pco.offset + node.boundingBox + local point` reconstructs world | PASS |
| 34 | LAS export large absolute coordinates | `(500000,5000000,100)`, default offset = local min | round-trip within 0.001 m on each axis | within 0.0005 | 0.001 | Quantise `(p-offset)/scale`, store int32, decode `int·scale+offset` | PASS |
| 35 | COPC/EPT floating origin | COPC cube at 5 000 000 m | offset remains `(0,0,0)`; node translation is absolute | observed | exact | See limitation L2 | PASS (limitation recorded) |

## CRS conversion: WGS84 / UTM / EPSG, vertical datum

Independent reference: Snyder transverse-Mercator series (`k0=0.9996`, GRS80/WGS84) at the
zone-32 central meridian; values cross-checked against `proj4` to 0.7 mm.

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 36 | WGS84 → UTM 32N, origin | lon 9, lat 0 | E 500000, N 0 | 500000.000000, 0.000000 | 0.002 m | Snyder series, CM 9°E | PASS |
| 37 | WGS84 → UTM 32N | lon 9, lat 50 | E 500000, N 5538630.703274 | 500000.000000, 5538630.702867 | 0.002 m | Snyder series | PASS |
| 38 | Off-meridian | lon 8.9 / 10.5, lat 50 | E 492833.293096 / 607498.493361, N 5538635.494219 / 5539708.757186 | 492833.293096 / 607498.493361, 5538635.493812 / 5539708.756780 | 0.002 m | Snyder series | PASS |
| 39 | UTM → WGS84 | `(500000, 5538630.703274)` | lon 9, lat 50 | 9, 50.0000000037 | `1e-8` deg | Inverse projection; residual comes from truncated A⁶ series in the hard-coded northing | PASS |
| 40 | Scene → WGS84 exporter transform | UTM `(500000,5538630,123.5)` | `(9, 49.9999936784, 123.5)` | exact | `1e-4` deg | `proj4(EPSG:32632, WGS84)` round-trip < 1 mm | PASS |
| 41 | GeoJSON ordering | same point | `[lon, lat, height]` | `[9, 49.999993678, 42]` | `1e-8` deg | RFC 7946 position order | PASS |
| 42 | True north vector | UTM `(500000,5538630)`, 100 m, EPSG:32632 | `(~0, 100, 0)` | `(~0, 100, 0)` (threw before fix D4) | `0.01` m | Inverse-project WGS84 point 100 m north | PASS |
| 43 | Azimuth | north / grid east at 50°N | 0° / 90.00034° | 0° / 90.00034° | `1e-4`° | `atan2(Δlon, Δlat)` after projected→geographic conversion; meridian convergence explains 0.00034° | PASS |
| 44 | Vertical datum | ellipsoidal vs orthometric heights | no conversion implemented | heights pass through unchanged | — | README ("Known limitations") states no vertical-datum conversion | N/A (documented limitation L1) |
| 45 | NAD83 definitions | `EPSG:26910` / `UTM10N` | definitions use `towgs84=0,0,0` | WGS84→UTM10 differs by 0.0001 m | — | `viewer/map.ts`; real NAD83↔WGS84 shift is ~1 m, so this is an approximation | PASS (limitation L3) |

## Cesium synchronization

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 46 | Vertical FOV from `fovy` | 60° | 60° | 60° | `1e-9` | Pass through | PASS |
| 47 | Landscape horizontal FOV | horiz 90°, aspect 2 | 53.130102° | 53.130102° | `1e-9` | `2·atan(tan(h/2)/aspect)` | PASS |
| 48 | Portrait FOV | horizontal 90°, aspect 0.5 | 90° (Cesium `fov` is vertical in portrait) | 90° | `1e-9` | Cesium `PerspectiveFrustum.fov`: horizontal only when width ≥ height | PASS |
| 49 | Degenerate FOV | `fovy=0`, `fovy=π` | null | null | exact | Guard 1°..179° | PASS |
| 50 | Heading | north / east / west / antimeridian | 0, +π/2, −π/2, +π/2 | exact | `1e-12` | `atan2(east, north)` after lon wrapping | PASS |
| 51 | Pitch units | rise 100 m over 0.001° latitude | 41.9338° | 41.9338° (was 89.9994° before fix D1) | `1e-10` rad | `atan2(Δheight, Δhorizontal-metres)` with equirectangular approximation | PASS |
| 52 | Fly-to height | extent 100 m, FOV 60° | 86.602540 m | 86.602540 m | `1e-12` | `extent/2/tan(FOV/2)` | PASS |
| 53 | Pose projection | synthetic ECEF, `lookDistance=100` | position (100000,200000,500), target +100 X, radius 500, yaw −π/2, pitch 0 | exact | `1e-9` | ECEF→cartographic→toScene pipeline | PASS |
| 54 | Projection failure | `toScene` returns null | null | null | exact | Guard in `computeCesiumCameraFrame` | PASS |

## Exporters

| # | Test case | Input | Expected | Actual | Tolerance | Reference calculation | Result |
|---|---|---|---|---|---|---|---|
| 55 | LAS 1.2 header | 2 format-2 points | header 227, offset 227, record 28, count 2, returns [1,1,0,0,0] | exact | exact | LAS 1.2 spec byte offsets | PASS |
| 56 | LAS quantization round-trip | points 100.000..101.234 | scale 0.001, offset = per-axis minima, decoded within 0.0005 | within 0.0005 | 0.001 m | int32 quantization | PASS |
| 57 | LAS int32 overflow | northing 5 000 000, scale 0.001, offset 0 | throw; previously stored `705032704` (705032.704 m) | throws | — | int32 range −2 147 483 648..2 147 483 647 | PASS (fix D5) |
| 58 | LAS return counters | returns 1 and 6 | `[1,0,0,0,0]` | `[1,0,0,0,0]` | exact | Return 6–7 cannot be represented in the five LAS 1.2 counters | PASS |
| 59 | LAS intensity/returns/class/RGB | intensity 1000, return 1/2, class 2, RGB 255/0/128 | exact values; RGB ×257 | exact | exact | Point format 2 layout | PASS |
| 60 | DXF 3D polyline | closed triangle | flags 9, vertex flags 32, Z preserved | exact | exact | R12 group code 70 | PASS |
| 61 | DXF 2D polyline | closed 2D profile | polyline flag 1, vertex flag 0 (was 32) | exact | exact | 2D vertices must not carry the 3D-polyline flag | PASS (fix D7) |
| 62 | DXF 2D mapping | point `(100,200,5)`, mileage 12.5 | drawing `(12.5,5,0)` | exact | exact | `x = mileage ?? x`, `y = z`, `z = 0` | PASS |
| 63 | CSV values | `(1.23456,2.34567,3.45678)` | `1.235,2.346,3.457` | exact | exact | `toFixed(3)` | PASS |
| 64 | CSV optional columns | attributes present on one point | columns appended, blanks elsewhere | exact | exact | Presence check over all points | PASS |
| 65 | GeoJSON polygon ring | clockwise 1x1 square | 5 positions, CCW, first = last | exact | exact | Signed shoelace area sign; RFC 7946 §3.1.6 | PASS |
| 66 | GeoJSON bounds guard | projected `(500000,5000000)` with identity transform | throw "outside WGS84 bounds" | throws | — | Longitude ±180, latitude ±90 | PASS |
| 67 | GeoJSON height | z=33.123456 | 33.123 | exact | `1e-3` | `heightPrecision=3` | PASS |

## Defects found and fixed

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| D1 | `headingPitchBetween` mixed degrees and metres, so pitch was almost always ±90° | 100 m rise over 0.001° latitude → 89.9994° instead of 41.9338° | convert Δlon/Δlat to metres with `π/180·6378137` before `atan2` |
| D2 | LAS 1.0–1.2 `LASDecoder` read classification from byte 16 (scan angle) instead of byte 15 | synthetic record class=2, scan angle=45 → returned 45 | read byte 15 for formats 0–3 |
| D3 | `Utils.getNorthVec` passed `"EPSG:32632"` to `proj4.defs`, throwing a parser error | `havn't handled ":" in keyword` | use `proj4(projection, 'WGS84')` for EPSG codes, as `computeAzimuth` already did |
| D4 | `Exporters.toLAS` silently wrapped out-of-range quantized coordinates through `DataView.setInt32` | y=5 000 000 m at 1 mm scale → 705 032.704 m | explicit int32 range check with a clear error |
| D5 | `computeDem` ignored `boundingBox.min`, so nonzero minima shifted/rasterized the wrong cells | point x=11 in box [10,12] → column 63 instead of 32 | subtract min; negative indices are now skipped explicitly |
| D6 | DXF 2D polylines wrote vertex flag 32 (3D polyline vertex) | 2D output had `70=32` per vertex | write `70=0` in 2D mode |
| D7 | `MeasurementEngine.computeAngle` returned 90° for a zero-length ray while `Measure` returned 0 | coincident BA → 90° | explicit zero-length guard, returns 0 rad |
| D8 | `Measure.showAzimuth` is inert: setter exists but no code updates/computes the azimuth node | code inspection: `showAzimuth` only stored, `update()` never touches `this.azimuth` | **open** — implementing it would add a feature; recorded here |
| D9 | `PointCloudOctree.getPointsInProfile(profile, maxDepth)` synchronous branch constructs `ProfileRequest` with the wrong arguments and then reads `request.boundingBox` | code inspection: `getProfile(start,end,width,depth)` calls `new ProfileRequest(start,end,width,depth)` against signature `(pointcloud, profile, maxDepth, callback)`; `ProfileData` receives a `Vector3` as `profile` | **open** — callback path is correct and used; synchronous API needs a redesign, not a numeric patch |

## Known limitations (not changed)

| ID | Limitation | Evidence / impact |
|---|---|---|
| L1 | No vertical-datum (geoid/orthometric) conversion | Heights pass through as ellipsoidal; documented in README "Known limitations". Supplying a projection that already handles the height reference is required. |
| L2 | COPC/EPT keep absolute node translations; no floating origin | `PointCloudCopcGeometry`/`PointCloudEptGeometry` set `offset=(0,0,0)` and `sceneNode.position` is the absolute node minimum. Positions are float32 relative to node minima, but the model translation stays at world magnitude (e.g. 5e6 m, float32 ULP ≈ 0.5 m in GPU matrix). POC does subtract its minimum into `offset`. |
| L3 | NAD83 projections use `towgs84=0,0,0` | `viewer/map.ts` EPSG:26910–26919 and `UTM10N` treat NAD83 as coincident with WGS84; measured 0.0001 m at San Francisco instead of the real ~1 m datum shift. |
| L4 | Pixel-readback point picking not exercised | Requires a live WebGL context; only the ray/node-selection and node-descent stages were accepted headlessly. |

## New and extended tests

- `tests/core/gis-crs-cesium.test.ts` — 17 tests: UTM control values, inverse and exporter
  round-trips, north vector/azimuth, vertical FOV (including portrait), heading/pitch,
  fly-to height, Cesium pose projection and failure handling.
- `tests/core/gis-math.test.ts` — 18 tests: measurement readouts, degenerate angle, profile
  cut planes/mileage/rotation, volume and clip raycast/offsets, polygon clip matrices,
  octant split, transformed AABB, picking prefilter/descent, DEM origin, LAS byte layout,
  large-offset decode, POC floating origin, COPC absolute bounds.
- `tests/core/exporters-las.test.ts` — added large-coordinate round-trip, int32 overflow
  rejection, return-counter edge case.
- `tests/core/exporters-dxf.test.ts` — added 2D vertex-flag check.

## Result

All 203 tests in 31 files pass, including 35 new GIS/math assertions and the extended
exporter cases. No code was committed or pushed.
