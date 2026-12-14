# Final acceptance

## Result

Work order completed on the final tree. Every FAIL, UNSUPPORTED and BLOCKED row
was implemented and exercised. One row remains PARTIAL because no vendored
EPT/COPC point tile carries actual normals; the schema/header mapping and shared
upload path are tested, but decoded EPT normal XYZ cannot be asserted without
real source data.

| Status | Before | After |
|---|---:|---:|
| PASS | 57 | 70 |
| PARTIAL | 6 | 1 |
| FAIL | 3 | 0 |
| UNSUPPORTED | 4 | 0 |
| BLOCKED | 1 | 0 |
| Total | 71 | 71 |

The remaining PARTIAL is `R13 Normals`: `attributesFromEptSchema` /
`attributesFromLasHeader` and the shared normal capability correctly expose
`NormalX/Y/Z` and legacy packed normals, and the shared upload path is covered;
the in-repo EPT/COPC fixtures have no normal values to decode and compare.

## Required gates (final tree)

| Gate | Result | Evidence |
|---|---|---|
| All supported tools in coverage matrix | PASS | 71 rows |
| Reproducible crashes fixed | PASS | 6/6, registry C1-C6 |
| Open defects not marked PASS | PASS | only R13 caveat; O9/O10 are environment/pre-existing limits |
| Independent measurement/math tests | PASS | M01-M07 browser independent values, plus unit math |
| Rendering visual evidence | PASS | pixel/point-membership specs, software WebGL 2 |
| No regression in previously working features | PASS | 60 Vitest files / 363 tests; 46 Playwright tests |
| `npm run typecheck` | PASS | exit 0 |
| `npm run build` | PASS | ESM dist + declarations |
| `npm test` | PASS | 60 files / 363 tests |
| Browser E2E on final HEAD tree | PASS | 46 tests / 10 files, 8.2 min |
| Consumer integration from tarball | PASS | Node ESM, TypeScript strict, Vite vanilla and React mounts |
| `npm run lint` | PASS | exit 0; 4 pre-existing warnings only |
| npm publish / release tag | NOT PERFORMED | explicitly excluded |

## What changed

- **V13:** save/load now preserves box, polygon, screen and sphere clip volumes,
  stable volume types, `clipTask`, `clipMethod`, and the stored Euler order
  (ZXY for screen clips). Round-trip is asserted by world matrices, clip
  membership and post-load pixel effect.
- **P06:** direct `ProfileTool` cancel/destroy removes only the incomplete
  profile, restores listeners/controls and disposes completed profiles on
  teardown. Width survives save/load.
- **S03/S04/S05:** canvas selection for volumes, polygon clips, measurements and
  profiles (marker-to-parent resolution with a 2 px drag threshold); reachable
  translate/rotate/scale gizmo with volume-only gating and local-extent scale
  anchoring; Delete scoped to the focused viewer with input/drag guards.
- **M09:** SphereVolume toolbar insertion, radius/volume semantics, selection,
  transform, cancel, delete and stable save/load.
- **P02/P04/P05:** profile width editing in the existing panel, Fit View, wheel
  scale and CSV export verified in the browser.
- **A04/A06:** annotation global/individual visibility updates DOM, sprites and
  hit testing; POV saves and restores camera position, target and orientation.
- **N08/N09:** tracked fly-to with cancel/supersede/destroy; real Cesium 1.127
  camera/input handoff and cleanup in the browser fixture.
- **R03/R11/R13/R14/R15:** HQ capability surfacing (unsupported shape/opacity
  disabled or marked, no silent override); classification cull guarded by
  `has_classification`; shared normal capability; LAS/LAZ GPS decode and EPT
  float64 normalization; geometry-driven filter defines for legacy, modern,
  missing and multi-cloud attributes.
- **Scene lifecycle:** profile/overlay detach-only scene swaps, A→B→A with both
  scenes populated, Viewer destroy cleanup.

## Verification commands

```text
npm run typecheck                                  PASS
npm run build                                      PASS
npm test                                           60 files / 363 tests PASS
npx playwright test -c tests/browser/playwright.config.ts
                                                   46 tests / 10 files PASS (8.2 min)
npm run lint                                       PASS (4 pre-existing warnings)
npm pack --pack-destination /tmp                   PASS
consumer: node check.mjs                           PASS
consumer: tsc --strict check.ts                    PASS
consumer: Vite vanilla build + Chromium mount      PASS (1 canvas)
consumer: Vite React build + Chromium mount        PASS (12 toolbar buttons)
```

Consumer fixture caveat: a bare static server does not host the legacy
`resources/` directory, so annotation/compass textures return 404. Package
import, viewer construction, canvas and toolbar mount have no page errors; this
is the documented consumer hosting requirement, unchanged by this work order.

## Remaining limits

1. **R13 EPT/COPC normals** — no real EPT/COPC tile with normals is vendored.
   Needed: a small real EPT/COPC fixture with known `NormalX/Y/Z` values and a
   decode/browser assertion of decoded XYZ and shading. Do not mark PASS until
   that data exists.
2. **N09 Cesium runtime** — the test uses real Cesium 1.127 from
   `/tmp/cesiumpkg`; it is not vendored. A fresh checkout skips N09 with the
   provisioning message. Needed: a pinned test-only Cesium artifact or a
   fixture that provisions it without touching the shared package.
3. **Native OS tooltips** — binding is verified via `title`/`aria-label`; OS
   popup pixels need a headed desktop session.
4. **Vanilla `loadGUI` full bootstrap** — pre-existing
   `VRButton.createButton(...).then is not a function` still aborts the legacy
   bootstrap after toolbar creation. Toolbar itself is covered separately.
5. **Physical GPU acceptance** — software WebGL 2 (SwiftShader) only; no
   physical-GPU claim.

## Evidence accounting

The matrix has 71 rows. 64 rows cite browser evidence; 7 rows are unit,
integration or source-only evidence. These are not counts of distinct tools
operated: some rows are scenarios (C01-C04), one bundles six presets (N06), and
one is a disabled-control case (R10). Exact "distinct tools operated" and
"independently math-validated" totals are not recoverable from the docs alone.
The clearly documented independent math group is M01-M07, plus separate numeric
groups for V06 georeferenced clipping, N05 framing, N06 preset angles, N07
projection matrices/rays/ortho point size, A06 POV orientation and M09 sphere
volume, all in browser tests.
