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
| No regression in previously working features | PASS | 62 Vitest files / 379 tests; 51 Playwright tests |
| `npm run typecheck` | PASS | exit 0 |
| `npm run build` | PASS | ESM dist + declarations |
| `npm test` | PASS | 62 files / 379 tests |
| Browser E2E on final HEAD tree | PASS | 51 tests / 11 files, 6.4 min |
| Consumer integration from tarball | PASS | 5 packed-tarball apps: Vite vanilla, Vite React 19, Webpack 5, Next.js 16, subpath/CDN |
| `npm run package:validate` | PASS | publint `All good!`; attw exit 0 (esm-only) |
| `npm pack --ignore-scripts` | PASS | 352 entries, 3.8 MB packed / 7.6 MB unpacked; no datasets/caches/tests/maps |
| `npm run lint` | PASS | exit 0; 4 pre-existing warnings (enum values, declaration merging) |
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
npm test                                           62 files / 379 tests PASS
npx playwright test -c tests/browser/playwright.config.ts
                                                   51 tests / 11 files PASS (6.4 min)
npm run lint                                       PASS (4 pre-existing warnings)
npm run package:validate                           PASS
npm pack --ignore-scripts --pack-destination /tmp  PASS 352 entries, 3.8 MB
cd tests/consumer && npm run build && npx playwright test
                                                   5 apps PASS (43 s)
consumer: node ESM import + strict TypeScript       PASS
```

Consumer apps serve the package `resources/` directory through the documented
custom asset base; the asset-resolution work removed development-path coupling,
and the Vite/Webpack/Next/subpath consumer runs record zero 404s for required
resources. The old bare-static-server caveat no longer applies when the
documented `runtime.setResourcePath` / resource base is configured.

## Remaining limits

1. **R13 EPT/COPC normals** — no real EPT/COPC tile with normals is vendored.
   Needed: a small real EPT/COPC fixture with known `NormalX/Y/Z` values and a
   decode/browser assertion of decoded XYZ and shading. Do not mark PASS until
   that data exists.
2. **N09 Cesium runtime** — real Cesium 1.127 is provisioned by
   `npm run cesium:prepare` into the gitignored `.cache/cesium` (Windows-safe,
   atomic, no shared `node_modules` mutation). A missing runtime fails N09 with
   the exact provisioning command instead of skipping. A fresh checkout must run
   that command (or `npm run test:browser`, which does).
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


## Release readiness (production integration work order)

| Area | Result |
|---|---|
| Asset resolution | Central `resolveResourceUrl`; default root works in source dev and shipped `dist`; Vite/Webpack/Next/subpath/relative/CDN bases tested; 0 required-resource 404s |
| Dependency portability | No `/tmp` or absolute dev paths; Cesium cache script handles Windows spaces; missing Cesium fails loudly |
| Public API | Typed Viewer event map/overloads, `deleteSelection`, `loadPointCloud` abort signal, typed `PointCloudOctree \| PointCloudArena4D` result, React prop/usePotree types exported; `setLanguage` documented unsupported (warn once) |
| Consumer matrix | Vite vanilla, Vite React 19, Webpack 5 production, Next.js 16 client-only, subpath + custom CDN base: all mount, load the real lion fixture, use tools, round-trip projects, unmount cleanly; 5/5 Playwright |
| Lifecycle leak fixed | `DeviceOrientationControls` window listeners are removed in `Viewer.destroy()`; counts balanced across route mounts (consumer matrix) |
| Polygon clip placement fixed | Vertices are placed at the clicked NDC at click time; right-click finalizes at ≥3 vertices; no synthetic post-click drag; deterministic selection/Delete |
| Package | `publint` All good; attw exit 0; 352 entries, 3.8 MB packed, no datasets/caches/maps/tests |
| Fresh checkout / Windows | Linux fresh checkout reproduced; Windows path handling implemented and documented, but no Windows run was performed on this host |
| GPU | Software WebGL 2 only; `docs/release/GPU-ACCEPTANCE.md` holds the unrun Windows physical-GPU procedure |

Known consumer limits: `setLanguage` is an unsupported no-op; a few Viewer
runtime internals remain index-signature typed; EPT/COPC decoded normals still
lack a real fixture (R13).

## Performance work order (HEAD after `24ebc913`)

- CPU render loop reduced on SwiftShader: small-view update 0.30 → 0.20 ms,
  render 0.60 → 0.40 ms, loop 1.30 → 0.80 ms (median of five interleaved runs);
  4-cloud render 3.70–3.90 → 2.40 ms.
- Redundant GL submission removed: `vertexAttribPointer` 1052 → 8 per frame,
  `enableVertexAttribArray` 1050 → 6, `bindBuffer(ARRAY_BUFFER)` 1054 → 10,
  `useProgram` 10.7 → 6.5.
- Memory/lifecycle fixes: old-scene visibility cache release, pooled-worker
  handler teardown, EPT/COPC root eviction, lazy EDL shadow target and EDL
  disposal, hidden-cloud attribute restore.
- FPS on software WebGL is GPU-emulation-bound and unchanged; no 60 FPS GPU
  claim. Physical-GPU acceptance remains in `docs/release/GPU-ACCEPTANCE.md`.
- Details and artifacts: [performance report](../performance/README.md).
- Final gates on this tree: 63 Vitest files / 381 tests, 51 Playwright tests /
  11 files, typecheck/build/lint pass.

## Performance work order (HEAD after `24ebc913`)

- CPU render loop reduced on SwiftShader: small-view update 0.30 → 0.20 ms,
  render 0.60 → 0.40 ms, loop 1.30 → 0.80 ms (median of five interleaved runs);
  4-cloud render 3.70–3.90 → 2.40 ms.
- Redundant GL submission removed: `vertexAttribPointer` 1052 → 8 per frame,
  `enableVertexAttribArray` 1050 → 6, `bindBuffer(ARRAY_BUFFER)` 1054 → 10,
  `useProgram` 10.7 → 6.5.
- Memory/lifecycle fixes: old-scene visibility cache release, pooled-worker
  handler teardown, EPT/COPC root eviction, lazy EDL shadow target and EDL
  disposal, hidden-cloud attribute restore.
- FPS on software WebGL is GPU-emulation-bound and unchanged; no 60 FPS GPU
  claim. Physical-GPU acceptance remains in `docs/release/GPU-ACCEPTANCE.md`.
- Details and artifacts: [performance report](../performance/README.md).
- Final gates on this tree: 63 Vitest files / 381 tests, 51 Playwright tests /
  11 files, typecheck/build/lint pass.
