# Potree 2.0 — Functional Tools Audit

Branch `refactor/npm-package`, audited HEAD `881f3f17` plus this completion work order.
Environment: Linux ARM64 VPS, Chromium headless + ANGLE/SwiftShader (software
WebGL 2). No physical-GPU acceptance claim is made.

## Scope and method

The audit covered the React viewer, the standalone/vanilla toolbar, engine tools,
scene management, rendering modes, navigation/input lifecycle, and the npm
tarball consumer. Evidence is from:

- direct source review with file:line references;
- independent numeric harnesses for measurement, volume, clipping transforms and
  navigation (worker reports in `agents/`);
- Vitest regression tests, including new tests for the defects below;
- Playwright tests driving real clicks, drags, wheel, keyboard, touch and file
  drops against a live WebGL viewer;
- built npm tarball consumed by plain Node, TypeScript and Vite (vanilla and
  React mounts).

Workers were orchestrated per domain; their reports are preserved in `agents/`
and their findings were re-checked and integrated centrally.

## Before/after

| Before this work order | After |
| --- | --- |
| Baseline `881f3f17` passed typecheck/build/unit tests but had 3 FAIL, 4 UNSUPPORTED, 1 BLOCKED and 6 PARTIAL rows | All supported tools drove a live viewer with no uncaught page/console error; the reproducible crashes listed in `defect-registry.md` are fixed |
| Browser harness was absent after upstream ESM-only cleanup | `tests/browser/` restored against HEAD, retargeted to `@hungtx2001/potree`, plus a new `functional.spec.ts` |
| Screen clip used the polygon tool; georeferenced clouds were culled incorrectly | Real `ScreenBoxSelectTool`, cloud transform in visibility, world-space depth range |
| Measurement completion fired early; Escape/cleanup leaked partial objects | Completion after the required committed points; Escape and cancel remove incomplete objects |

## Counts

- Tools/controls inventoried: **71** (matrix includes sub-controls and explicit
  scenarios).
- PASS: **70**; PARTIAL: **1** (`R13`: no vendored EPT/COPC point tile with
  normals); FAIL: **0**; UNSUPPORTED: **0**; BLOCKED: **0**.
- 64 matrix rows cite browser evidence; 7 are unit/integration/source-only.
  These are row counts, not distinct tools operated.
- Reproducible crashes found: **6** (all fixed): project drop ReferenceError,
  polygon-clip marker placement, zero-area screen clip singularity, custom
  attribute `getRange`, orthographic NaN point/depth path, vanilla clip-box
  `args.type` constructor.
- Other fixed logic/geometry defects: **24** (registry C/L entries).
- Open limitations: R13 EPT/COPC normal source, Cesium runtime provisioning,
  native tooltip pixels, legacy `loadGUI VRButton` bootstrap.
- New regression coverage: 51 browser tests in 11 files, 379 unit tests in 62
  files, five packed-tarball consumer apps, and package/declaration validation.

## Evidence index

- [Tool coverage matrix](tool-coverage-matrix.md)
- [Defect registry](defect-registry.md)
- [Mathematical validation](mathematical-validation.md)
- [Browser test results](browser-test-results.md)
- [Dataset coverage](dataset-coverage.md)
- [Final acceptance](final-acceptance.md)
- [Screenshots](screenshots)
- [Domain audit reports](agents/)

## Limits

- Software rendering only; physical-GPU shader acceptance remains a PC task.
- Cesium camera/control handoff is exercised with real Cesium 1.127 provisioned
  by `npm run cesium:prepare` into `.cache/cesium`; a missing runtime fails N09
  with that command instead of skipping.
- R13 EPT/COPC normal mapping is implemented and unit-tested, but no vendored
  EPT/COPC point tile carries actual normals; decoded XYZ remains unproven.
- Native OS tooltips cannot be captured in page screenshots; binding is verified
  through `title`/`aria-label`.
- Consumer must host `resources/`; a bare static server returns 404 for legacy
  annotation/compass assets without affecting import or mount.
