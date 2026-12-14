# Browser test results

Environment: Chromium (Playwright), ANGLE/SwiftShader software WebGL 2,
Linux ARM64. Harness: `tests/browser/` retargeted to `@hungtx2001/potree`; the
npm package is rebuilt before tests.

## Final command and result

```text
npm run build
npx playwright test -c tests/browser/playwright.config.ts
```

Final tree: **51 tests / 11 files passed**, 6.4 min.

| Spec | Tests | Business assertions |
|---|---:|---|
| `assets.spec.ts` | 5 | built-dist vanilla + React, source dev, `/app` subpath, relative and absolute CDN resource bases; 0 required 404s |
| `browser.spec.ts` | 1 | every supported format loads; classified LAS hide/restore; unclassified lion retention |
| `camera-cesium.spec.ts` | 7 | N05 framing, N06 presets, N07 matrices/rays/ortho size, N08 cancel/supersede, N09 real Cesium handoff |
| `functional.spec.ts` | 8 | real clicks for all measurement kinds, clipping, POV, wheel, profile, drop, no-cloud, rapid switching |
| `measurement-math.spec.ts` | 7 | M01-M07 against independent values, offset 500000, degenerates |
| `profile-annotation.spec.ts` | 2 | width extraction/export, Fit View, wheel, annotation global visibility, POV restore |
| `project-roundtrip.spec.ts` | 1 | box/screen/polygon/sphere clips, task/method, save→destroy→load, pixel effect |
| `rendering-attrs.spec.ts` | 6 | GPS/return-number filters, missing classification, normals, EPT extra, HQ capability |
| `selection-transform.spec.ts` | 10 | selection/drag threshold, Delete, translate/rotate/scale anchor, polygon select, scene A→B→A, sphere volume, two viewers |
| `toolbar-audit.spec.ts` | 2 | icons/active/disabled, georeferenced screen clip |
| `ui.spec.ts` | 2 | React UI groups/drawers/classification/profile/touch; scene-swap detach |

Screenshot: `screenshots/georef-clip.png`; tests also write
`/tmp/potree-ui-desktop.png`, `/tmp/potree-ui-mobile.png` and
`tests/browser/test-results/final.png`.

## What is proven (not no-crash)

- **Measurement math:** point labels at exact coordinates, distance 5/17/offset
  5, area 100/6/offset 100, circle center/radius and collinear rejection, height
  5/0, angle 90/45/180/duplicate 0, azimuth 0/45/90/180/270/315/offset north and
  zero-length hidden.
- **Clipping:** screen box drag, zero-area rejection, georeferenced x=500000
  inside/outside pixels, polygon 3 vertices, task/method combinations, remove
  recovery, and save/load of box/screen/polygon/sphere with world matrices and
  membership.
- **Profiles/annotations:** width changes extraction and CSV bytes, Fit View
  restores framing, wheel changes scale, global hide/show affects DOM and 3D
  marker, POV restores position/target/orientation.
- **Selection/transform:** stationary marker click selects parent, drag does not,
  Delete removes only the focused viewer's selection, translate/rotate/scale
  change world matrices, opposite box/sphere face stays fixed, scene swap leaves
  only active-scene overlays.
- **Navigation:** fly-to cancel/supersede, Fit all eight bbox corners inside NDC,
  six preset angles, perspective/ortho matrices/rays, ortho `uOrthoHeight` and
  point size, Cesium camera/input ownership and cleanup.
- **Rendering:** filters cull by known attribute values and reset, GPS/return
  number membership, unclassified cloud retained when class 0 hidden, normals
  shaded, EPT extra rendered, HQ unsupported modes marked.

## Consumer integration

`npm pack` produced `hungtx2001-potree-2.0.0-alpha.1.tgz`; a temp project
installed it with `three` and TypeScript:

- plain Node ESM import: PASS.
- `tsc --strict`: PASS.
- Vite vanilla build + Chromium mount: PASS, one canvas, `__consumer.ready`.
- Vite React build + Chromium mount: PASS, 12 toolbar buttons,
  `__consumerReact.ready`.

Consumer must host `resources/` itself; the bare static server returned 404 for
legacy annotation/compass textures. No page error or failed import occurred.

## Not exercised / limits

- Physical GPU shader acceptance; software WebGL 2 only.
- N09 needs real Cesium 1.127 provisioned at `/tmp/cesiumpkg`; the test skips
  with a clear message when absent.
- Native OS tooltip popup pixels.
- `Viewer.loadGUI` legacy bootstrap (pre-existing `VRButton` promise error);
  toolbar injection itself is covered.
- EPT/COPC normals have schema/header mapping tests but no vendored point tile
  with actual normal values.
