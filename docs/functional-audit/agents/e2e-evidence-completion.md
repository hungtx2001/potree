# Independent browser E2E and evidence reconciliation

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `881f3f17`.
Shared worktree; only `tests/browser/**` and this report were changed. No
`src/**` edits, no `SaveProject`/`LoadProject` edits, no final audit-doc edits.

## Changes made

- `tests/browser/main.js` — replaced the classification block that expected
  hiding class 0 to cull the unclassified `lion_takanawa/cloud.js`. It now
  loads `lion_takanawa_las/cloud.js` (declared `pointAttributes: "LAS"`, all
  points class 0) for hide/restore and loads plain `lion_takanawa/cloud.js` for
  R11 retention. Reports the four real pixel counts and the decoded attribute
  names.
- `tests/browser/browser.spec.ts` — asserts the classified fixture really has
  a `classification` attribute, the unclassified fixture does not, hidden class
  count is <20% of visible, restore returns points, and the unclassified frame
  stays populated.
- `tests/browser/globals.d.ts` — types for the new classification result.
- `tests/browser/ui.spec.ts` — the React `None`/`All` path now asserts R11
  retention on unclassified lion, then loads the classified LAS fixture through
  a real `loadPointCloud` and asserts hide/restore pixel changes. The old
  assertion that `None` must change >200 pixels on unclassified lion is gone.
- `tests/browser/ui-main.tsx` — additive harness API: `loadCloud(url, name)`
  (replace cloud, fit, wait for rendered pixels, return decoded attributes),
  `setMeasurementPoints(points)` and `measurementSnapshot()` (computed values
  and rendered label text of the active measurement).
- `tests/browser/measurement-math.spec.ts` — new 7-test browser spec for
  M01-M07. Each tool is started with the real React toolbar button, then its
  markers are placed at exact world coordinates; assertions compare the tool's
  own computed values and label text with independent constants.

## Commands and results (final tree)

```text
npm run typecheck
  PASS (exit 0)

npm run build
  PASS (dist built, declarations built)

npx vitest run tests/core/measure.test.ts tests/core/profile-width.test.ts \
  tests/core/classification.test.ts tests/core/las-classification.test.ts
  4 files / 38 tests passed

npx vitest run tests/core/attributes.test.ts tests/core/loaders.test.ts \
  tests/core/parity-regressions.test.ts tests/core/profile-tool-lifecycle.test.ts
  4 files / 37 tests passed

npx playwright test -c tests/browser/playwright.config.ts
  45 tests in 10 files passed (8.4m), fresh build, Chromium + SwiftShader WebGL 2
  N09 Cesium test ran against the real /tmp/cesiumpkg 1.127 runtime (not skipped)
```

Targeted runs used during the work: `measurement-math.spec.ts` 7 passed; the
repaired `ui.spec.ts` + `browser.spec.ts` 3 passed. The pre-change full run on
the same tree failed exactly two tests: `browser.spec.ts` classification
(`{"ok":false,"before":11956,"after":11956}`) and `ui.spec.ts` (`None` diff 0
vs >200). Both were the stale unclassified-cloud assumption, not product
regressions.

Screenshots: no new screenshots from this work. Existing tests still write
`/tmp/potree-ui-desktop.png`, `/tmp/potree-ui-mobile.png`,
`docs/functional-audit/screenshots/georef-clip.png`,
`tests/browser/test-results/final.png`.

## What the browser suite now proves

46 tests / 10 files. Counts by file: browser 1, camera-cesium 7, functional 8,
measurement-math 7, profile-annotation 2, project-roundtrip 1, rendering-attrs
6, selection-transform 9, toolbar-audit 2, ui 2.

- **M01-M07 math, independent expected values** (`measurement-math.spec.ts`):
  point coordinate label `1.235 / 2.346 / 3.457` and
  `500,000.000 / 500,000.000 / 0.000`; distance `5`, `17` and offset `5` with
  `5.00 m` / `12.00 m` labels; area `100`, `6`, offset square `100`; circle
  center `(1.5,2,0)`, radius `2.500`, offset center `(500001.5,500002,0)`, and
  collinear points rejected (circle/radius hidden, finite center); height `5.00
  m` in both orders and `0.00 m` for equal Z; angle `90/45/180°` and duplicate
  vertex `0`; azimuth `0/45/90/180/270/315°`, offset north `0.00°`, zero-length
  hidden. Real toolbar start for every tool; exact points are placed by the
  harness because a click can only pick a cloud point.
- **Real click/drag input + checked scene result** (not no-crash):
  - measurements: `functional.spec.ts` real canvas clicks for all 7 kinds with
    exact marker counts and post-completion immutability; `ui.spec.ts` start and
    Escape cleanup for all 7; `toolbar-audit.spec.ts` asserts the real option
    flags per tool; `Remove all measurements` click clears them.
  - volumes/clips: box insert by mouse and touch, sphere drag with
    `4/3·π·r³`, clip volume start/cancel, screen clip drag (view unchanged),
    georeferenced screen clip at x=500000 (inside retained, outside removed),
    polygon clip 3 vertices, clip tasks none/inside/outside pixel ratios,
    any/all methods, remove-all recovery.
  - profiles/annotations: profile clicks, real width input widening sample
    count, wheel scale change, Fit View click restores framing, CSV bytes/lines;
    annotation/POV create and title click restores camera position, target and
    orientation (dot > 0.999); global `setShowAnnotations(false)` hides DOM
    element and 3D marker and restores both.
  - selection/transform: click selects and drag does not; Delete removes and
    clears selection; translate/rotate/scale gizmo drags change volume
    state/world matrix while the opposite face stays fixed; polygon clip
    select/Delete; measurement/profile markers select parent and Delete removes
    only it; Delete is viewer-scoped (two viewers, focused canvas only, host UI
    focused deletes nothing).
  - navigation: Orbit/Earth/Flight/Helicopter control identity, fit-to-screen
    all 8 bbox corners inside NDC with near/far/pivot checks, six presets,
    perspective/ortho matrices/rays and ortho `uOrthoHeight`/point size, fly-to
    supersede/cancel with no stale camera write, real Cesium camera ownership,
    tool/handoff modes and controller cleanup.
  - project/lifecycle: two box clips + sphere + polygon + profile + annotation
    saved, scene destroyed, loaded from the serialized JSON, compared
    field-by-field, and clip-task/method pixel effect reproduced; drop of a
    project file produces no `viewer is not defined`; scene swap, 100
    viewer create/destroy cycles, all toolbar groups without a cloud.
- **Classification migration**: both the UI `None`/`All` path and the vanilla
  harness now prove (a) classified LAS hides and restores points, and (b)
  unclassified lion stays rendered with class 0 hidden. Both fixture attribute
  lists are asserted.

## Evidence accounting (exact, from test code)

What is provable from the current test files:

- Browser suite: **46 tests / 10 files**, all passing.
- Measurement tools with **real canvas/toolbar input** and a checked scene
  result: **7/7** (M01-M07; `functional.spec.ts` click paths,
  `toolbar-audit.spec.ts` option wiring, `ui.spec.ts` cleanup).
- Measurement tools with **independent browser math expectations**: **7/7**
  (M01-M07, `measurement-math.spec.ts`, 38 `expect` calls over real labels and values).
- Additional browser numeric groups: N05 bbox framing (8 corners), N06 preset
  angles, N07 projection matrices/rays/ortho point size, A06 POV orientation,
  M09 sphere volume, V06 georef clip proportionality.
- Exact profile-width **inside/outside/boundary sample membership** is only in
  `tests/core/profile-width.test.ts` (unit), not browser; the browser proves
  widening changes the extracted sample count and the CSV export length.
- LAS GPS **decoded values** and EPT/COPC normal-name mapping have independent
  numeric expectations only in `tests/core/attributes.test.ts` /
  `loaders.test.ts` (37 unit tests above). The in-repo LAS/COPC files store
  GPS zeros and only the Potree 1.x fixture has normals, so no browser test can
  assert non-zero decoded GPS or an EPT/COPC normal source.
- Exact "tools operated" totals are **not recoverable from the audit docs
  alone**: the matrix's `browser + unit` tag for M01-M07 previously meant only
  insertion/cleanup, not math. After this change the M01-M07 browser claim is
  backed by independent values; other rows still need the classification below.

Rows still static/unit-only or weaker than PASS:

- R01/R02/R04 point size/budget/sizing: material/unit or source-only.
- R05 EDL: real toggle, state assertion only (no EDL pixel comparison).
- R07 background: no browser coverage in the current suite.
- R08/R09/R10: real attribute-button clicks assert the active attribute name
  and disabled state, not rendered pixels/values.
- R12 return-number colour mode: loader/unit; the browser filter test does
  exercise the return-number range.
- R13: lion normals render is browser-proven; EPT/COPC `NormalX/Y/Z` naming is
  unit-only and has no non-Potree-1.x fixture.
- R14: decoder precision is unit-only; the real fixtures carry zero GPS.
- P04 profile Fit: real click plus source; no independent expected framing.
- P06 direct `ProfileTool` cancel: unit lifecycle (source now removes the
  incomplete profile on cancel), not browser.
- A02 annotation title edit: unit only. A03 removal tree/event: no browser test
  in the current suite; event listener exists in `LayersPanel`.
- S01/S02 scene tree and inspector: no browser test in the current suite.
- S06 multiple-cloud profile aggregation: no dedicated browser test; format
  loading is sequential.
- V03 "Clip volume" box tool: started/cancelled in `ui.spec.ts`, but no
  completed insertion with pixel proof (screen clip and polygon clip are
  completed).
- V08 highlight: button state only, no highlight pixel sample.
- N08: supersede/cancel/no-stale-write is proven, but input enters through
  `InputHandler.onMouseWheel`, not a real DOM dblclick/wheel event.
- C01: the drop test proves no reference error; full project load is proven by
  the API roundtrip test, not by a browser file drop.

Unproven/blocked in this environment: C05 consumer-tarball install (not part of
the Playwright suite); non-zero LAS/LAZ GPS values and EPT/COPC normal sources
(no fixture data).

## Source defects

No source defect blocked a test. All browser and scoped unit tests pass on the
final tree. `docs/functional-audit/final-acceptance.md` still lists V13, R03,
R11, P06 and S03-S05 as open; the final tree now passes browser evidence for
V13 (project roundtrip), R03 capability, R11 missing-attribute retention, P06
unit lifecycle, and S03-S05 selection/transform/Delete. That document was not
edited here per scope.
