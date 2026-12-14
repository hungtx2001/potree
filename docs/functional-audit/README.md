# Potree 2.0 — Functional Tools Audit

Branch `refactor/npm-package`, audited HEAD `914f74b2` plus this work order's fixes.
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

Workers were orchestrated per domain; their read-only reports are preserved in
`agents/` and their findings were re-checked and fixed centrally.

## Before/after

| Before this work order | After |
| --- | --- |
| 914f74b2 passed typecheck/build/unit tests but had reproducible browser crashes and clipping defects | All supported tools drove a live viewer with no uncaught page/console error; the reproducible crashes listed in `defect-registry.md` are fixed |
| Browser harness was absent after upstream ESM-only cleanup | `tests/browser/` restored against HEAD, retargeted to `@hungtx2001/potree`, plus a new `functional.spec.ts` |
| Screen clip used the polygon tool; georeferenced clouds were culled incorrectly | Real `ScreenBoxSelectTool`, cloud transform in visibility, world-space depth range |
| Measurement completion fired early; Escape/cleanup leaked partial objects | Completion after the required committed points; Escape and cancel remove incomplete objects |

## Counts

- Tools/controls inventoried: **71** (matrix includes sub-controls and explicitly
  unsupported entries).
- Tested with real browser input: **51**.
- PASS: **57**; PARTIAL: **6**; UNSUPPORTED: **4**; BLOCKED: **1**; FAIL: **3**
  (open non-crash gaps listed in `final-acceptance.md`).
- Reproducible crashes found: **6** (all fixed): project drop ReferenceError,
  polygon-clip marker placement, zero-area screen clip singularity, custom
  attribute `getRange`, orthographic NaN point/depth path, vanilla clip-box
  `args.type` constructor.
- Other fixed logic/geometry defects: **20** (registry L1-L20).
- Open documented gaps: **10** (registry O1-O10).
- New regression coverage: 13 browser tests, 4 POC/measurement unit cases,
  vanilla/attribute tests and consumer integration checks.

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
- Cesium camera/control handoff was source-audited; a live Cesium viewer is not
  installed in the browser fixture, so that integration is BLOCKED for E2E.
- Save/load of polygon clip state and clip task/method is not serialized; marked
  open, not PASS.
- Native OS tooltips cannot be captured in page screenshots; binding is verified
  through `title`/`aria-label`.
