# Mathematical validation

Independent checks used synthetic coordinates with known answers, not the
viewer's own readouts. Harnesses were run with `vite-node`/`node` and are
summarized here; the durable regression cases live in Vitest.

## Measurement formulas

| Quantity | Implementation | Independent case | Expected | Actual | Result |
|---|---|---|---|---|---|
| 3D distance | sum of `point.distanceTo(next)`, closing segment only when `closed` | (0,0,0)→(3,4,0); (0,0,0)→(3,4,0)→(3,4,12) | 5; 17 | 5; 17 | PASS |
| Distance at large coordinates | same, world doubles | (500000,500000,0)→(500003,500004,0) | 5 | 5 | PASS |
| Area | fan of cross products / 2 (3D, not XY projection) | 10×10 square; triangle (0,0),(4,0),(0,3); tilted 10×10 on y=z; non-planar quad | 100; 6; 100√2; √12500 | same | PASS |
| Perimeter | closed distance | 10×10 square | 40 | 40 | PASS |
| Angle | `acos(dot(BA,BC)/(|BA||BC|))` with zero guard | 90°, 45°, 180°, duplicate vertex | π/2, π/4, π, 0 | same | PASS |
| Height | `max(z)-min(z)` | (0,0,100)→(5,5,105); reversed; equal z | 5; 5; 0 | same | PASS |
| Circle center | intersect perpendicular bisectors of AB/AC in the triangle plane | right triangle (3,0,0),(0,4,0),(0,0,0); offset +500000 | (1.5,2,0), r=2.5; offset preserved | same | PASS |
| Circle degeneracy | `AC × AB` magnitude guard | collinear, duplicate, near-collinear | no center, geometry hidden | null center, visible=false, no NaN | PASS |
| Azimuth | clockwise from north in XY: `-atan2(Δx,Δy)` | N/E/S/W/NE/NW; UTM32 east; zero length | 0/90/180/270/45/315; ≈90.00034°; undefined | same; NaN for zero | PASS |

MeasurementEngine cross-checks (`computeDistance`, `computeArea`,
`computeAngle`, `computeBoxVolume`, `computePerpendicularDistance`) are covered
in `tests/core/measure.test.ts`.

## Browser-level independent M01-M07

`tests/browser/measurement-math.spec.ts` starts each tool from the real React
toolbar and places exact world coordinates, then compares the viewer's labels
and values against independent constants: point coordinates including
500000 offsets, distance 5/17/offset 5, area 100/6/offset 100, circle
center/radius and collinear rejection, height 5/0, angle 90/45/180/duplicate 0,
and azimuth 0/45/90/180/270/315/north/zero-length. 7 tests, all passing.

## Volume and clipping

- Box volume: `|sx·sy·sz|`; unit box `(2,3,4)` → 24; negative scales use
  absolute extents. Sphere: `4/3π·a·b·c`; `(1,2,3)` → `8π`. PASS.
- Clip-box transform: node AABB is cloud space; clip inverse is world→[-0.5,0.5].
  Correct order is `clipBox.inverse * pointcloud.matrixWorld * node.boundingBox`.
  Numeric case: cloud box `[-10,10]`, offset x=500000, node `[-8,8]`.
  - inverse only: mapped to `[-25000.4,-0.4]` → 0 nodes (bug).
  - inverse×matrixWorld: `[-0.4,0.4]` → intersects unit cube → node kept.
  Browser test with the real cloud translated to x=500000 confirms inside pixels
  remain and outside pixels are removed under `SHOW_INSIDE`.
- Screen depth: world AABB `[499990..500010]`, camera 412 m away → depth range
  `[400.18,424.44]` with the fixed world bounds vs negative local-range values at
  HEAD. Browser screen clip made a finite, non-mirrored box.
- Zero-area clip: scale `(0,0,z)` has determinant 0. Viewer now updates the
  matrix before testing determinant and screen tool cancels zero-area drops; no
  zero inverse is uploaded.
- Clip signature: task, method, every box inverse and initialized polygon marker
  counts are compared per frame; changes dirty visibility before culling.

Sphere volume is `4/3πr³` on the unit-sphere geometry with non-uniform scale
documented as `4/3π·sx·sy·sz`; built-bundle save/load restores the stable type
and radius. Clip save/load is asserted by world matrices, clip membership and
post-load pixels for box, screen, polygon and sphere volumes.

## Navigation

Direction = `(0,1,0)` rotated by pitch about X, then yaw about Z. Presets:
top (0,−π/2)→(0,0,−1), bottom (−π,π/2)→(0,0,1), front (0,0)→(0,1,0),
back (π,0)→(0,−1,0), left (−π/2,0)→(1,0,0), right (π/2,0)→(−1,0,0). All matched
the live camera in the browser suite.

Orthographic projection uses `left/right=±radius`, `top/bottom=±radius/aspect`;
the ratio equals canvas aspect. Orthographic fov now has a finite equivalent for
point-size/depth uniforms, removing `NaN` in HQ/paraboloid paths.

## Degenerate inputs

Covered by tests: duplicate points (distance 0, angle 0, circle hidden), fewer
than 3 area points (0), collinear polygon (0), zero-length azimuth (hidden),
zero-area screen clip (no volume), missing point cloud (all controls finite), and
cancellation during drag (no stale object).

## Commands

```text
npx vitest run tests/core/measure.test.ts
  29 tests passed (includes degenerate circle/azimuth/POC names)

npx vitest run tests/core/gis-math.test.ts tests/core/clip-gpu-parity.test.ts
  PASS (volume/transform, crop precision, clip selection/highlight)
```

Worker independent harness summaries: `agents/measurement-audit.md`,
`agents/clipping-audit.md`.
