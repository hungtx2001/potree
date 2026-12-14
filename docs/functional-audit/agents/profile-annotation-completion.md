# Profile / annotation completion (P06, P02, A04, A06, P04, P05)

Repo: `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `881f3f17`.
Scope: profile tool lifecycle, profile width editing, annotation global visibility, POV restore, Fit View / export evidence.
Files changed: `src/viewer/profile.ts`, `src/viewer/viewer.ts` (`updateAnnotations` only), `src/core/Scene.ts` (`removeProfile` only), `src/core/tools/ProfileTool.ts`, `src/core/tools/Profile.ts`, `src/core/tools/ProfileRequest.ts`, `src/react/ProfileViewer.tsx`, `src/core/tools/Annotation.ts`, `src/core/tools/AnnotationTool.ts`, plus new tests.

## P06 — direct `ProfileTool` cancellation (single owner)

- `ProfileTool` now owns the active insertion (`activeInsertion`) and exposes `cancel()` / `destroy()`.
- Cancel removes the trailing preview marker, clears the matching `InputHandler.drag` to `null` (never `startDragging(null)`, which production turns into a fresh stale drag record), removes both canvas and viewer listeners, and — only when `points.length < 2` — removes the profile from `Scene.profiles`, the overlay scene, and disposes its meshes. Completed profiles are never touched.
- A second cancel is a no-op (`ended` flag); starting a new insertion cancels the previous one.
- `viewer.destroy()` dispatches `cancel_insertions` while `_isDestroyed` is set; the tool then drops its `update`, `render.pass.perspective_overlay` and `scene_changed` listeners.
- `onSceneChange` now detaches stale overlay profiles, leaves the retired scene's completed profiles intact, and adds profiles already present in the new scene (fixes the overlay desync on scene swap without breaking A→B→A).
- `Profile.dispose()` releases per-marker listeners (drag/drop/mouseover/mouseleave), meshes' geometries/materials, and the shared sphere geometry; it is idempotent (`disposed` getter).
- `ProfileTool.onRemove` disposes a completed profile removed through `Scene.removeProfile`; `ProfileTool.destroy` (triggered by `viewer.destroy()` even with no insertion active) disposes every remaining completed profile in the overlay.
- Verification: `tests/core/profile-tool-lifecycle.test.ts` — 10 tests (Escape, direct `cancel()`, tool switch, viewer destroy with a completed profile, scene change, marker listener detach, completed-profile removal, intact A→B→A geometry with update/raycast/setWidth, explicit-dispose re-add rebuild, headless `Scene.removeProfile` disposal), all passing.

## P02 — profile width editing

- `ProfileViewer` header now has a width control (`input[data-potree-profile-width]`, `aria-label="Profile width"`) bound to the active profile. The value is shown in the scene display unit and converted back to stored units; it subscribes to `width_changed` so external changes stay in sync.
- `Profile.setWidth` rejects non-finite/non-positive widths (protects profiles loaded without a width) and updates the profile box geometry through `update()`.
- `ProfileRequest` snapshots `profile.width` at construction, so one request can never mix points from two widths; `getAccepted` and the node-intersection radius use the snapshot.
- `ProfileWindowController` now cancels the previous requests on every recompute, keeps a generation counter, and ignores `onProgress` from superseded requests — old-width data cannot overwrite the new window/export.
- `recompute()` has a real trailing throttle (100 ms) instead of the old guard that nulled its own schedule; a width change is never dropped, it is coalesced.
- Verification: `tests/core/profile-width.test.ts` (geometry update, invalid width rejection, half-width boundary exactly excluded/included, request snapshot, stale-generation rejection) and the browser test below.

## A04 — annotation global visibility

- `src/viewer/viewer.ts`, `updateAnnotations()` only: calls `scene.annotations.setAnnotationsShown(showAnnotations !== false)` and returns early when hidden.
- `Annotation` owns the switch: `_annotationsShown` on the root, `annotationsShown` getter, `setAnnotationsShown()` applies to every descendant; DOM elements are hidden/shown (`display`) and POV markers get `visible` toggled. `Annotation.visible` now reports effective visibility, so viewer marker creation/visibility honors the switch too.
- Annotations added while hidden are synced in `add`; the annotation titlebar/description opt back into pointer events so an annotation can actually be clicked (the container remains `pointer-events: none`).
- `AnnotationTool` pushes `viewer.showAnnotations` on `show_annotations_changed`, on `scene_changed`, at construction, and after insertion.
- Verification: `tests/core/annotation-visibility.test.ts` (DOM + sprite + individual visibility + descendants added while hidden) and the browser test (DOM `display:none`, marker invisible, `elementFromPoint` no longer hits the annotation, then show restores both).

## A06 — POV save/restore

- `AnnotationTool.startInsertion` fills missing `cameraPosition`/`cameraTarget` for POV insertions from the active camera + `view.getPivot()`, so `hasView()` is true even when the caller only marks the intent.
- `Annotation` clones `cameraPosition`/`cameraTarget` so the stored viewpoint is a snapshot.
- Insertion sets `annotation.scene` immediately, so a title click works before the first render.
- `moveHere()` restores position and target via `Utils.moveTo`; orientation follows from the target (`View.direction`), verified numerically.
- Save/load fields already round-trip in `SaveProject`/`LoadProject` (not modified).
- Verification: `tests/core/annotation-pov.test.ts` (capture + tween restore + orientation dot product) and the browser test (POV annotation survives a `setScene` swap, title click restores position, pivot and direction within tolerance).

## P04/P05 — Fit View and export evidence

- `ProfileWindow.fitToContents()` extracts the old auto-fit block so Fit View applies immediately instead of waiting for new points; `addPoints` reuses the same helper. `ProfileViewer` calls it and keeps the legacy fallback for borrowed windows.
- Browser evidence: real toolbar click creates a profile, seeded real samples; width edit changes `profileInfo().numPoints`; CSV export bytes/lines > 0; wheel changes `profileScale`; clicking Fit View restores the data framing without errors.

## Follow-up — completed-profile disposal and width round-trip

- Completed profile disposal is owned by `ProfileTool`: removal through `Scene.removeProfile` disposes listener refs and GPU buffers, and `viewer.destroy()` (via its `cancel_insertions` dispatch) disposes all overlay profiles. Scene swaps only detach the overlay and leave the `Profile` object intact, because the retired scene still owns it. Selection/transform and `SaveProject` were not touched.
- `Scene.removeProfile` has a single-method fallback (`profile.dispose?.()` after the `profile_removed` dispatch), so headless/API removal without a `ProfileTool` still releases resources; `dispose()` is idempotent.
- A disposed profile keeps its `points`; `Profile.rebuild()` recreates spheres/edges/boxes and listeners if the same instance is explicitly added back (`ProfileTool.onAdd` calls it defensively). The A→B→A path detaches only, so `update()`/`raycast()`/`setWidth()` still see intact geometry.
- `ProfileWindowController` now detaches every `marker_moved`/`marker_added`/`marker_removed`/`width_changed` listener through one `_detachProfile()` used by `setProfile`, `destroy`, and a `profile_removed` scene listener; removing a bound profile (or scene change) clears `profile`, cancels requests, and resets the window instead of leaving stale references.
- Width round-trip verified with `tests/core/profile-save-load.test.ts`: `saveProject` writes `width` (`src/viewer/SaveProject.ts:50-57`), `loadProject` restores it through `loadProfile` → `profile.setWidth(data.width)` (`src/viewer/LoadProject.ts:331-345`). A saved width of `7.25` survives to the restored profile and its box scale; a legacy project with no width falls back to `1` instead of `NaN`. `LoadProject` does not drop the width, so no change was needed there.

## Commands and results

```
npm run build
# ✓ built (dist refreshed; browser tests load dist/*.js)

npx tsc --noEmit
# only unrelated files owned by parallel agents reported errors:
#   tests/browser/_debug.spec.ts(7,29)
#   tests/browser/selection-transform.spec.ts(134,20)
# no error in any file listed above

npx vitest run tests/core/profile-tool-lifecycle.test.ts tests/core/profile-controller.test.ts \
  tests/core/profile-save-load.test.ts tests/core/profile-width.test.ts \
  tests/core/profile-request.test.ts tests/core/profile-sync.test.ts
# 6 files, 27 tests passed (A→B→A update/raycast + controller release covered)

npx vitest run tests/core/profile-tool-lifecycle.test.ts tests/core/profile-width.test.ts \
  tests/core/annotation-visibility.test.ts tests/core/annotation-pov.test.ts \
  tests/core/profile-request.test.ts tests/core/profile-sync.test.ts \
  tests/core/annotation-editing.test.ts tests/react/profile-window.test.ts \
  tests/react/profile-units.test.tsx tests/react/cleanup-insertions.test.ts
# earlier run: 10 files, 43 tests passed

npx playwright test --config tests/browser/playwright.config.ts tests/browser/profile-annotation.spec.ts
# 2 passed (27.7s)
```

## Remaining gaps

- `LoadProject` still does not restore `annotation.radius` (D11); out of this task's file ownership. Position/target POV round-trips.
- `Scene.removeMeasurement`/`removeVolume` still do not dispose their objects (only profiles have the fallback); those tools are outside this task's ownership.
- `ProfileWindow` Fit View uses the render-area size; a borrowed `loadGUI` window with a hidden internal area still falls back to 300×200 (D4). The React-owned path is correct.
- Profile width UI is a numeric input; no slider/step presets.
- Browser tests run against `dist/`; `npm run build` is required after source changes before `playwright test` (the repo's `test:browser` script already does this).
