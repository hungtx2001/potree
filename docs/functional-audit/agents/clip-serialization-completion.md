# V13 clip/project serialization + C01 full project load

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `881f3f17`.
Owner: `src/viewer/SaveProject.ts`, `src/viewer/LoadProject.ts`,
`tests/core/save-project.test.ts`, `tests/browser/project-roundtrip.spec.ts`.
No changes to selection, camera, profile or renderer/material files.

## Contract implemented

Saved project additions:

- `settings.clipTask` / `settings.clipMethod` as the numeric `ClipTask` /
  `ClipMethod` values (read through `viewer.getClipTask()` /
  `viewer.getClipMethod()`).
- Volume type strings are derived from `instanceof` (`SphereVolume`,
  `BoxVolume`, `ClipVolume`), not `constructor.name`. The published bundle
  minifies class names (e.g. `SphereVolume` -> `Pe`), which made a saved sphere
  load back as a `BoxVolume`.
- `polygonClipVolumes[]` with `uuid`, `name`, `initialized`, `visible`,
  `markers` (NDC `Vector3.toArray()`), `viewMatrix`, `projMatrix` (16 elements
  each) and the frozen camera pose (`type`, `position`, `quaternion`,
  `rotationOrder`).

Load behavior:

- `loadSettings` restores `clipTask`/`clipMethod` only when a stored number is
  present, so old projects keep the viewer default instead of gaining an
  undefined mode.
- `loadPolygonClipVolume` rebuilds the frozen camera (`PerspectiveCamera` /
  `OrthographicCamera` by saved `type`), constructs `PolygonClipVolume`, copies
  `viewMatrix`/`projMatrix` verbatim, restores marker NDC positions and adds it
  to `scene.polygonClipVolumes`. Duplicate `uuid`s are skipped like every other
  scene collection.
- `markVisibilityDirty()` runs after the synchronous collections and again after
  the point-cloud promises settle, because clip-volume add/remove does not
  invalidate the visibility cache by itself.
- Box and sphere volumes keep the existing `position`/`rotation`/`scale`/
  `clip`/`visible`/`uuid` round-trip; `loadVolume` resolves the constructors
  from the stable type string and includes `ClipVolume`.
- Rotation is restored with `rotation.fromArray(saved)` so the Euler order
  (`rotation.toArray()[3]`, `ZXY` for screen boxes from the viewer camera)
  survives. A 3-argument `rotation.set()` would fall back to XYZ and move the
  clip box.

Screen clipping: the project contract has no separate screen-clip entity.
`ScreenBoxSelectTool` creates a `BoxVolume` with `clip = true`, world position,
scale derived from the drawn rectangle and a rotation copied from the active
camera, preserving the camera's `ZXY` order. Saving that via the box
path is lossless (position, rotation including order, scale, clip, visible,
uuid); the browser test includes a rotated clip box that exercises the same
fields. No screen-clip state is silently dropped.

## Evidence

Unit (`tests/core/save-project.test.ts`, 5 tests):

- two box clip volumes (different transforms, one `visible=false`) plus one
  polygon clip volume (4 NDC markers, frozen perspective camera) are saved,
  `JSON.stringify`/`parse`d and loaded into a fresh `Scene`;
- asserts volume count/type/name/uuid/position/rotation/scale/clip/visible, and
  polygon uuid/name/initialized/markers/viewMatrix/projMatrix/camera type+pose;
- asserts restored `clipTask`/`clipMethod`;
- a second test writes one `SphereVolume` and one `ClipVolume`, asserts the
  saved types are the stable strings, loads them, and asserts
  `instanceof SphereVolume` (not `BoxVolume`), radius `scale.x`, and
  `getVolume() == 4/3*pi*r^3`; the clip volume restores as `ClipVolume` with
  its transform;
- a ZXY screen-clip box with nonzero pitch/yaw saves a 4-element rotation
  (`[x, y, z, "ZXY"]`); after load the order is `ZXY`, the world matrix matches
  element-wise, and box clip membership matches. The test also computes the
  XYZ-ordered matrix and asserts its membership differs, so it would fail on
  the old 3-argument restore;
- CPU render-equivalence: shader membership (`proj * view * world` then polygon
  NDC even-odd test, and box `inverse` against the `[-0.5, 0.5]` cube) is
  bit-identical for original and loaded volumes and contains both inside and
  outside samples;
- covers `NONE/ANY`, `HIGHLIGHT/ALL`, `SHOW_OUTSIDE/ANY` combinations and legacy
  projects without `polygonClipVolumes`/clip mode (viewer defaults preserved);
- loading the same project twice does not duplicate volumes.

Browser (`tests/browser/project-roundtrip.spec.ts`, 1 test):

- loads `/ui.html` and the `lion_takanawa` fixture (the only point-cloud fixture;
  no fixture project with volumes exists, so the project is generated through
  `saveProject` and loaded from a `data:` URL while the point cloud itself is
  fetched from its real `/pointclouds/...` URL);
- creates two box clip volumes (one rotated), one `SphereVolume` instantiated
  from the same Vite-served bundle the viewer uses (verified by
  `instanceof BoxVolume`), and a polygon clip via
  `clippingTool.startInsertion`, plus a two-marker height profile and one
  annotation; saves with `clipTask=SHOW_INSIDE`, `clipMethod=INSIDE_ALL`;
- asserts the saved sphere `type === "SphereVolume"` and its serialized scale;
- destroys all volumes and point clouds, loads the saved JSON, and asserts
  point-cloud name, volume count/kind/transform, polygon markers/matrices,
  profile points/uuid, annotation title/position/uuid, material clip arrays and
  the restored clip mode; the loaded sphere is still a `SphereVolume` with the
  same radius and `getVolume() == 4/3*pi*r^3`;
- re-render evidence: `SHOW_INSIDE` vs `NONE` changes > 1000 canvas pixels;
  same task restores the frame within < 500 changed pixels; pre-save and
  post-load frames differ by < 5000 pixels (same camera/LOD/streaming noise);
- repeats the cycle with `SHOW_OUTSIDE`/`INSIDE_ANY` and again asserts the
  loaded mode and a > 1000-pixel clipping effect.

Commands and results:

```
npx tsc --noEmit
  PASS (no output)
npx vitest run tests/core/save-project.test.ts tests/core/parity-regressions.test.ts
  PASS: 2 files, 13 tests (5 + 8)
npm run build
  PASS (dist regenerated for the browser fixture imports)
npx playwright test -c tests/browser/playwright.config.ts project-roundtrip.spec.ts
  PASS: 1 test, 13.5 s / 15.8 s wall (port 4173 was free; no concurrent Playwright run)
```

## Remaining gaps

- `SphereVolume` with `clip = true` is still ignored by the viewer clip
  assembly (pre-existing risk from `clipping-audit.md`). Its type, transform and
  volume now survive a round-trip, but the viewer still does not clip with it.
- `PolygonClipVolume.visible` is preserved but the renderer only filters on
  `initialized`; hiding a polygon clip volume has no rendering effect. That is
  viewer behavior, not a serialization loss.
- Polygon picking (`PointCloudOctree.pick`) still copies only `clipBoxes`; the
  restored polygon clips do not affect picking. Out of scope for serialization.
- `projMatrix` is saved verbatim, so restoring a polygon volume with a hand-edited
  matrix keeps that matrix; it is not re-derived from the camera. This is
  intentional (renderer truth) and covered by the unit test.
