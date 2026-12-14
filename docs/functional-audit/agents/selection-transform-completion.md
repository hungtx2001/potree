# Selection, TransformationTool, Delete key, SphereVolume

Baseline: `881f3f17` on `refactor/npm-package`. Shared worktree with parallel agents
(profile, save/load, renderer, camera, attribute work were changing files at run time).

## Files changed

- `src/core/navigation/InputHandler.ts`
  - Exported `isTextEntryTarget` and `canDeleteSelection` guards.
  - `registerSelectable`/`unregisterSelectable`: attaches `select`/`deselect`
    listeners (the listeners `getHoveredElements` picks by), sets `object.selected`,
    and maintains a `BoxHelper` outline unless the object owns an `outline`.
  - `updateSelectionOutlines` refreshes outlines on the viewer `update` event.
  - `onMouseUp`: stationary presses select; pointer movement `> 2px` does not.
    Insertion drags start at the tool button, so their start/end distance also
    rejects selection after placement.
  - Raycast hits resolve to the nearest selectable ancestor, so clicking a
    measurement/profile marker sphere selects the parent `Measure`/`Profile`.
  - Mouse/touch press focuses the canvas explicitly (`preventDefault` suppresses
    implicit focus), which the viewer-scoped Delete handler uses for ownership.
  - Removed the canvas-only Delete branch (single delete path is the viewer guard).
- `src/core/tools/PolygonClipVolume.ts`
  - `raycast`: projects the world ray into the insertion camera's NDC and tests
    the resulting 2D segment against the stored polygon (point-in-polygon plus
    segment/edge intersections). Marker positions are NDC, not world geometry,
    so this is the only correct picking path.
  - `selected` accessor plus `outline`: yellow `LineLoop` of the polygon at the
    insertion camera's NDC z = 0 plane, visible only while selected.
  - Homogeneous `w` clipping keeps rays in front of the insertion camera.
- `src/core/tools/ClippingTool.ts`
  - Polygon insertion now starts the next marker drag in a macrotask, not a
    microtask. Microtasks run between event listeners, so the old handoff ran
    before `InputHandler.onMouseUp` cleared the drag and every later marker stayed
    at (0,0) — real placed polygons were degenerate.
- `src/viewer/viewer.ts` (selection/Delete/gizmo wiring only)
  - Registers the clipping marker scene as interactive so polygon clips are
    raycast; scene add/remove events register/unregister volumes, polygon clip
    volumes, measurements and profiles; scene switch re-registers and clears the
    gizmo.
  - Document Delete/Backspace handler is scoped to its own viewer:
    `deleteOwnerRoot()`/`ownsDeleteEvent()` accept the event only when the event
    target or `document.activeElement` is the viewer canvas or inside its
    `.potree_container` subtree. Two viewers no longer delete each other's
    selections; unrelated host UI focus deletes nothing.
  - `deleteSelection()` removes through the owning Scene APIs (volume, polygon
    clip volume, measurement, profile, legacy ClipVolume, annotation), detaches
    polygon clip volumes from the marker scene, dispatches `object_removed`,
    resets selection/outlines and deactivates the transform tool.
- `src/core/tools/TransformationTool.ts`
  - Exported `TransformMode` and `isTransformableObject`: **volume types only**
    (`Volume` covers Box/Sphere/clip-flagged volumes, plus legacy `ClipVolume`).
    Polygon clip volumes are excluded because their markers are fixed
    screen-space coordinates, not a local matrix.
  - Measurements and profiles are rejected: their measurement math,
    `ProfileRequest` and `SaveProject` read raw point arrays, so an Object3D
    transform would not move the markers/labels and would vanish on reload.
    Annotations are not `Object3D` at all.
  - `activate(mode)` rejects activation (`enabled = false`, no gizmo, toolbar
    shows unpressed) unless exactly one transformable object is selected.
  - `deactivate()`, `setMode(mode)`, `clearSelection()`; selection changes
    attach/detach automatically; non-transformable selections are filtered out.
  - Activation focuses the canvas so the viewer-scoped Delete handler still owns
    the keyboard after a toolbar click.
  - Escape / `cancel_insertions` deactivates the gizmo.
  - Mode-specific handle visibility (translate / rotate / scale; focus handles in
    scale mode) and active-handle highlight.
  - Scale drag divides the signed cursor distance by the object's local geometry
    extent (Box spans 1, `SphereGeometry(1)` spans 2, so a larger/smaller sphere
    uses extent 2 independent of its current scale). The centre shift is
    `0.5 * extent * actualClampedScaleDelta`, so the opposite face stays fixed
    instead of the previous `drag/2` shift that only anchored a unit box. The
    local axis is rotated by the object quaternion, so anchoring also holds after
    rotation.
  - Gizmo bounds fall back to `Box3.setFromObject` for measurements/profiles with
    no `boundingBox`; gizmo hidden while disabled or when bounds are empty.
  - Renders on `render.pass.perspective_overlay` so the default StandardRenderer
    shows it too.
- `src/core/tools/VolumeTool.ts`
  - Documented sphere insertion; `radius` overrides the pointer-depth scale.
  - `onSceneChange()` detaches old-scene volume overlays and re-adds the active
    scene's pre-existing volumes without disposing (ProfileTool detach-only
    semantics), then moves `volume_added`/`volume_removed` listeners.
- `src/core/tools/MeasuringTool.ts` (authorized only for this scene-swap fix)
  - `onSceneChange()` detaches old `Measure` overlays (keeps the light) and
    re-adds the active scene's measurements without disposing, matching the
    volume/profile swap rules.
- `src/core/tools/Volume.ts` (comment only)
  - Sphere volume semantics: uniform scale gives `4/3*pi*r^3`; non-uniform scale
    is an ellipsoid `4/3*pi*a*b*c`.
- `src/react/FloatingToolbar.tsx`
  - `Sphere volume` item in Measurements; new `Transform` group (Translate /
    Rotate / Scale selection) reflecting tool mode via `aria-pressed`;
    `transform_changed` in the toolbar's viewer events.
- `tests/browser/ui-main.tsx` (harness)
  - `createSecondViewer()` / `addVolumeTo()` for the two-viewer Delete test;
    `addPresetMeasurement()`, `createAltScene()`, `addPresetSphere(scale)` for
    scene-swap and scale-anchoring coverage.
- `tests/core/selection-transform.test.ts` (new)
- `tests/browser/selection-transform.spec.ts` (new)
- `docs/functional-audit/agents/selection-transform-completion.md` (this report)

## Commands and results

Re-run after the final source edits (the Playwright run below is the last one):

```
npx tsc --noEmit
```
Clean, exit 0.

```
npx vitest run tests/core/selection-transform.test.ts tests/core/touch-navigation.test.ts
```
2 files passed, 28 tests passed (18 new selection/transform/polygon/sphere/scale
and scene-swap tests; 10 existing InputHandler touch tests). Scale unit coverage
asserts the opposite face stays fixed for BoxVolume and for SphereVolume at
scales 2, 1 and 0.25, plus the 0.1 clamp and the no-boundingBox path. The
scene-swap unit test runs a populated A -> B -> A scene event sequence and checks
the overlay children plus post-swap listener usability. No
`tests/core/volume*.test.ts` exists.

```
npm run build
npx playwright test -c tests/browser/playwright.config.ts selection-transform.spec.ts
```
Build succeeded, 10/10 tests passed in one run (1.7m):

1. Click selects a volume; orbit drag and insertion click do not; outline and
   `selected` appear; Delete removes it, clears selection/gizmo; empty click
   deselects.
2. Translate mode from the toolbar; real drag on `translation.x` changes position;
   Escape hides the gizmo; re-activation then Delete clears gizmo references.
3. Rotate mode drag changes the volume rotation; Scale mode drag changes its scale;
   both modes assert `aria-pressed`, `gizmoMode` and gizmo visibility. The Scale
   drag also asserts the BoxVolume's opposite local face point (a rotated box is
   used) moves less than 0.01 world units.
4. SphereVolume scale drag at scale 2 and at scale 0.5 (>1 and <1 unit radius)
   changes scale while the opposite local face point stays fixed within 0.01.
5. Polygon clip created by real canvas clicks is selected by clicking inside it
   (`selected=true`, outline visible) and Delete removes it from
   `scene.polygonClipVolumes` and the marker scene.
6. Point-measurement marker drag does not select; stationary marker click selects
   the parent `Measure` with outline; Delete removes only it. Height-profile marker
   click selects the parent `Profile`; Delete removes only it.
7. Two live viewers: selection in both, focus viewer A, Delete removes only A;
   focus an unrelated host button, Delete removes nothing from either viewer.
8. Sphere volume inserts by real drag; radius > 0 and `getVolume() == 4/3*pi*r^3`;
   sphere click-selection works; Escape during a new sphere insertion removes
   nothing extra.
9. Transform tool rejects a selected measurement and profile: activation leaves
   `enabled=false`, `tool.selection` empty, gizmo hidden, buttons unpressed, and
   their position/rotation/scale unchanged.
10. Real `Viewer.setScene()` A -> B -> A with both scenes populated by volume and
    measurement: B overlays appear on B, and after returning to A only A overlays
    and raycast targets remain (B objects absent), A objects still usable, and a
    new A volume reaches the overlay through the re-bound listener.

## PASS / remaining gaps

PASS (exercised end-to-end in Chromium/Playwright):

- Canvas selection with `selected` state and yellow outline for: Box/Sphere Volume,
  Measure (point measurement), Profile, PolygonClipVolume.
- Selection callback resolves marker-sphere hits to the selectable parent; real
  drags (> 2px) never select; stationary clicks select.
- Delete/Backspace: text entry and tool drags ignored; object removed through the
  Scene API; selection/outline/gizmo cleared; multi-viewer focus scoping verified.
- TransformationTool: toolbar activation, translate/rotate/scale drags on volumes;
  scale drags divide by local geometry extent and anchor the opposite face for Box
  (extent 1) and Sphere (extent 2, tested at radius 2 and 0.5), including clamped
  and rotated cases; volume-only type gating (Measure/Profile/Polygon/point cloud
  rejected), Escape
  cancel, deletion/scene-switch cleanup. Transformability is deliberately NOT
  offered where the object matrix is not the source of truth: measurement/profile
  markers are raw points, so a gizmo would produce wrong measurement math and a
  transform that SaveProject/LoadProject does not preserve.
- SphereVolume: toolbar entry, real drag insertion, radius/volume math, selection,
  delete, cancel.
- Scene swap: VolumeTool and MeasuringTool overlay scenes mirror only the active
  scene after A -> B -> A; old-scene overlay children are detached, not disposed,
  and listeners follow the active scene. Gizmo/selection tools already cleared.

Remaining gaps (not claimed as PASS):

- **ClipVolume (legacy) is unreachable**: no existing code instantiates
  `ClipVolume`; the clipping UI uses `Volume` with `clip: true` and
  `PolygonClipVolume`. Its class has `raycast`, and selection/delete work if an
  instance is added to a scene externally, but there is no in-product path.
- **PolygonClipVolume transform** is intentionally excluded: picking/outline work,
  but its clip region is fixed screen-space data, so a local-matrix gizmo would not
  move it.
- **Annotation canvas selection** is not wired: `Annotation` extends
  `EventDispatcher`, not `Object3D`; its marker is created lazily in
  annotation-owned viewer code. Delete handles an annotation if selected
  programmatically.
- **Sphere save/load round-trip** was not run (`SaveProject` writes
  `constructor.name`, `LoadProject` maps `SphereVolume`; verified by reading only,
  serialization is Agent 2's scope).
- EDL/HQ renderers draw the gizmo twice (their own pass plus the overlay listener);
  visually harmless but redundant.
