# Browser test results

Environment: Chromium (Playwright 1.66), ANGLE/SwiftShader software WebGL 2,
Linux ARM64. Harness: restored `tests/browser/` against HEAD and retargeted from
`potree2` to `@hungtx2001/potree`; the npm package is built before tests.

## Command

```text
npm run build
npx playwright test -c tests/browser/playwright.config.ts
```

Final HEAD-tree run: **13 tests passed** (4.4 min).

| Test | Real input | Business assertion | Result |
|---|---|---|---|
| `browser.spec.ts` loads every supported format | network/dataset loads, viewer dispose | non-root nodes load; no leak across viewers | PASS |
| no point cloud | clicks every toolbar subgroup item + utility controls | finite camera, no page errors | PASS |
| rapid switching/Escape/resize/camera | repeated clicks, drag, resize, Escape, orbit | no stale volumes/measurements; orbit works after cancel | PASS |
| constrained measurements | mouse clicks | Height/Azimuth exactly 2 points, Circle/Angle exactly 3; points do not mutate after completion | PASS |
| polygon clip + zero-area screen clip | 3 clicks + right click; click without drag | initialized polygon clip; zero-area leaves no volume/matrix | PASS |
| POV + orthographic HQ | click annotation; mode/HQ/shape switches | POV has camera position+target; ortho HQ renders >100 point pixels; no errors | PASS |
| wheel during screen clip | wheel while tool owns input | camera does not move | PASS |
| profile panel + annotation | 2 clicks + right; POV; Delete | profile canvas width >300; tree remains responsive | PASS |
| project drop | real DragEvent with File | no `viewer is not defined` console error | PASS |
| toolbar audit | every group/item click; theme; fullscreen; nav/display/clip/measure/volume/profile/POV | icons, active/disabled, state transitions, escape cleanup | PASS |
| georeferenced screen clip | x=500000 translated cloud + drag + tasks | inside pixels retained, outside removed; recovery after remove | PASS |
| React UI | window events, sliders, checkboxes, classification filter, profile, touch volume, scene swap | canvas full-bleed, drawers, render modes, touch placement, scene detach | PASS |
| React scene swap | scene swap during insertion | old scene retained profiles detached; drag cleared | PASS |

Screenshots: `screenshots/georef-clip.png` (georeferenced clip test) and the
toolbar-audit screenshots under `docs/toolbar-audit/screenshots/`.

## Consumer integration

`npm pack` produced `hungtx2001-potree-2.0.0-alpha.1.tgz`; a clean temp project
installed it with `three` and TypeScript:

- plain Node ESM import of `Viewer`, `loadPointCloud`, `Measure`, `BoxVolume`,
  `MeasurementEngine`: PASS.
- `tsc --strict` consumer import/types: PASS.
- Vite vanilla build + Chromium mount: one canvas, no page errors,
  `screenshots/consumer-tarball.png`.
- Vite React build + Chromium mount: 1 canvas, 11 toolbar buttons, no page errors,
  `screenshots/consumer-tarball-react.png`.

Consumer must host `resources/` itself; missing icon/texture requests were 404 in
the bare static server and do not affect package import/mount.

## Failures during the work order (fixed before final run)

- Classification test compared stale canvas frames because the 2D capture target
  was not cleared; `captureFrame` now clears before `drawImage`.
- No-cloud test held a stale sub-toolbar locator after the group auto-closed;
  test reopens the group per item.
- The initial polygon/zero-area/measurement tests exposed real product defects
  listed in `defect-registry.md`, then passed after fixes.

## Not exercised

- Physical GPU shader acceptance.
- Live Cesium viewer control handoff (no Cesium fixture).
- Native OS tooltip pixels.
- `Viewer.loadGUI` full legacy bootstrap (pre-existing VRButton promise error;
  toolbar itself is injected and covered by the vanilla class test).
