# Profile, annotation and scene-management functional audit

Repo: `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, HEAD `914f74b2`.
Mode: read-only. The only repo file written is this report; throwaway harnesses live in `/tmp/`.
No browser or Vite server was started. Existing `vitest`/`tsc` checks were run; UI layout claims are source-traced, not visually observed.

Scope: profile insertion/width/window/controller/point extraction/distance-elevation/chart-export/cancel/destroy; annotation create-edit-delete-visibility/viewpoint save-restore/offset precision; scene tree, selection/visibility, transformation tool, delete/remove-all, multiple clouds, scene switching, inspector/property panel.

## Feature matrix

`PASS` = behavior exercised with independent numbers; `PARTIAL` = happy path works but cleanup/UI/edge path defective; `FAIL` = required behavior broken; `UNSUPPORTED` = no UI or engine path exists.

| Feature | UI entry | Engine path | Happy path | Cancel/reset | Cross-tool / scene-swap risk | Status | Evidence |
|---|---|---|---|---|---|---|---|
| Profile insertion | React Measurements → Height profile (`src/react/FloatingToolbar.tsx:422`; `startTool('profile')` at `:239-253`) | `ProfileTool.startInsertion` (`src/core/tools/ProfileTool.ts:60-134`) → `Profile.addMarker`/`update` (`src/core/tools/Profile.ts:76-274`) → `Scene.addProfile` (`src/core/Scene.ts:384-391`); overlay mesh via `profile_added` (`ProfileTool.ts:33-47`) | Placeholder marker drags to cursor; two left clicks place two committed points once right click removes the trailing preview; `complete` is reported when `points.length >= 2` (`ProfileTool.ts:95-120`) | Right click → `cancel.callback`; Escape/another tool → `cancel_insertions` (`ProfileTool.ts:123`). React removes incomplete profiles (`FloatingToolbar.tsx:230-252`). Direct API cancel leaves the empty profile in `scene.profiles` (D12) | Profile overlay is not rebuilt/cleared on `setScene` (D6); old profile meshes stay interactive | PARTIAL | `/tmp/profile-scene-audit.ts`; `tests/react/cleanup-insertions.test.ts` |
| Profile width editing | No control in React panel, tree or inspector; width only set at first click (`ProfileTool.ts:80-88`) or via API `profile.setWidth` | `Profile.setWidth`/`getWidth` (`Profile.ts:190-204`); consumed by `ProfileRequest.getAccepted` as `width/2` (`ProfileRequest.ts:228-235`) | Programmatic width changes recompute a bound profile through `width_changed` (`profile.ts:1418-1422`) | None | Loading a project with missing `width` yields `undefined`/NaN and zero accepted points (`LoadProject.ts:265-280`) | UNSUPPORTED (editing) | source trace; `tests/core/profile-request.test.ts` |
| Profile window / controller | React panel `ProfileViewer` (`src/react/PotreeViewer.tsx:120-127`) creates `ProfileWindow` + `ProfileWindowController` on demand (`ProfileViewer.tsx:99-104`) | `ProfileWindow` (`src/viewer/profile.ts:388-1238`), `ProfileWindowController` (`:1240-1505`); samples via `pointcloud.getPointsInProfile` (`PointCloudOctree.ts:543-551`) → `ProfileRequest` (`ProfileRequest.ts:1-366`) | Controller binds `marker_*`/`width_changed`, resets the window, opens one request per visible cloud (`profile.ts:1407-1503`); chart points and `numPoints` update | Window/controller `destroy` remove listeners, cancel requests, dispose batches/renderer (`profile.ts:689-750`, `1379-1405`); close unmounts/destroys an owned window (`ProfileViewer.tsx:186-197`) | Controller never listens to `profile_removed`, `pointcloud_removed` or fully reacts to `scene_changed` (D7). React panel leaves the window's own `renderArea` hidden (D4) | PARTIAL | `/tmp/profile-throttle-audit.ts`; `tests/react/profile-window.test.ts` |
| Point extraction, mileage, elevation, width | Result consumed by profile chart, hover card, CSV/DXF/LAS | `ProfileData` (`ProfileRequest.ts:13-61`), `ProfileRequest.getAccepted` (`:200-260`) | Ground length uses XY only; mileage = cumulative ground distance + projection along segment; elevation retained as world Z after `position.z` offset; cut-plane distance `< width/2` | Request `cancel` clears queue and removes itself (`ProfileRequest.ts:352-365`); threshold path defective (D8) | Offset math assumes cloud translation equals `pointcloud.position`; rotation/scale/parent transform not inverted (`ProfileRequest.ts:200-260`, `src/viewer/profile.ts:751-782`) [INFERENCE for rotated clouds] | PASS (math, translation-only offsets) | `/tmp/profile-audit.ts`; `tests/core/profile-request.test.ts`; `tests/core/gis-math.test.ts` |
| Chart and export | React panel canvas/SVG; export menu `ProfileViewer.tsx:240-270` | WebGL profile scene (`profile.ts:923-967`, `1202-1238`); SVG axes (`:969-1053`); `exportDXF/CSV/LAS` (`:800-818`), `getProfilePoints` (`:751-782`) | DXF 2D/3D, CSV, LAS blobs; axes built in stored units then relabelled for display units (`src/react/displayUnits.ts:76-88`) | Close button hides/unmounts; exports are one-shot blobs | Chart geometry is sized from `renderArea.clientWidth` of a hidden node → 300×200 fallback in React (D4); Fit button has no effect (D5) | PARTIAL / FAIL (React sizing, fit) | `tests/react/profile-window.test.ts`; source trace |
| Profile cancel / destroy | Right click, Escape, toolbar close, viewer destroy | `ProfileTool` has no `destroy`; `viewer.destroy` destroys only the profile window/controller (`src/viewer/viewer.ts:1525-1531`) | Window/controller destroy is idempotent and cancels requests | Direct `ProfileTool` insertion cancel leaves incomplete profile (D12); listeners survive viewer destroy (D13) | Pending insertion cleanup depends on React `FloatingToolbar.trackPendingInsertion` (`FloatingToolbar.tsx:108-176`) | PARTIAL | source trace; existing window destroy test |
| Annotation creation | React Add annotation / Camera → Point of View (`FloatingToolbar.tsx:273-289`) | `AnnotationTool.startInsertion` (`src/core/tools/AnnotationTool.ts:30-123`) → `Annotation` (`Annotation.ts:57-273`) → `annotations.add` (`:545-565`) | Annotation is registered immediately, follows the picked point through `drag`, finishes on left mouseup, and survives as a scene annotation | Right click/Escape removes it (`AnnotationTool.ts:64-79`); React tracks it (`FloatingToolbar.tsx:273-280`) | Default position is a hard-coded demo coordinate until a point-cloud hit (D2); cancellation dispatches no removal event (D3) | PARTIAL / FAIL (placement, POV) | `/tmp/annotation-audit.ts` |
| Annotation editing (title/description) | Inline dblclick on annotation title/description DOM (`Annotation.ts:215-241`) | Contenteditable commit on blur; `input` updates `_title`/`_description`; blur normalises empty title (`Annotation.ts:200-241`) | Verified rename commit and empty-title fallback; Escape blurs without reaching the viewer | Blur on outside click; removing the annotation while editing loses the edit but no crash | Link text is display-only and not editable; description-close `document` listener can outlive deletion (D14) | PASS (title/description) | `tests/core/annotation-editing.test.ts` |
| Annotation deletion | Scene tree selection → inspector “Xóa đối tượng” (`SelectedObjectInspector.tsx:57-66`); API `Scene.removeAnnotation` (`Scene.ts:492-496`) | `Annotation.remove` (`Annotation.ts:579-586`) → `removeAllChildren` (`:588-595`), `dispose` (`:711-721`) | DOM element and camera marker are removed; children disposed recursively (verified 4-child removal leaves 0) | No event; no `scene.annotations` notification | No `annotation_removed` event, although LayersPanel subscribes to it (`LayersPanel.tsx:57-62`) → tree/map stale after Escape/API deletion (D3) | PARTIAL | `/tmp/annotation-audit.ts` |
| Annotation visibility | Scene tree eye (`LayersPanel.tsx:37-46`, `handleToggleVisibility` `:198-208`); API `annotation.visible` (`Annotation.ts:444-455`) | Viewer `updateAnnotations` hides skipped sub-trees/an out-of-frustum annotation (`viewer.ts:1842-2000`) | Hidden annotation DOM is hidden via `display=false`; 3D camera marker visibility follows `annotation.visible` | Toggle back restores display on the next rendered frame | `viewer.setShowAnnotations(false)` is stored/gettable (`viewer.ts:756-765`) but never read by `updateAnnotations`; global annotation flag is dead (D11) | PARTIAL | source trace |
| Camera viewpoint save/restore | Camera → Point of View; annotation title click calls `moveHere` | `Annotation.hasView`/`moveHere` (`Annotation.ts:664-709`); `Utils.moveTo` (`Utils.ts:267-295`); save/load camera fields (`SaveProject.ts:147-157`, `LoadProject.ts:217-232`) | Loaded annotations with `cameraPosition` + `cameraTarget` tween the view and get an overlay marker (`viewer.ts:1864-1906`) | No cancel; a second title click re-triggers the tween | Live-created POV has neither camera field, so `hasView() === false` and clicking does nothing (D1). `radius` is saved but not restored (D11) | FAIL (creation) / PASS (load-restore of position+target) | `/tmp/annotation-audit.ts`; `/tmp/save-roundtrip.ts` |
| Annotation offsets / precision | No UI; `installHandles` is never called from `src` | `Annotation.offset` (`Annotation.ts:25`), update draw (`viewer.ts:1916-1917`), save/load (`SaveProject.ts:143`, `LoadProject.ts:228-230`) | World `position` is stored as doubles; offset is a world-space delta; save→load preserved `[1.5,-2.5,0.25]` exactly and position `[100,200,300]` | Offset drag handles implemented but unreachable; `removeHandles` never called | Removing an annotation does not call `removeHandles`, leaving its DOM + `update` listener if a consumer installs them (D14) | LEGACY / UNREACHABLE | `/tmp/save-roundtrip.ts`; `/tmp/annotation-audit.ts` |
| Scene tree | Layers drawer Scene tab (`src/react/panels/LayersPanel.tsx:70-208`, `SceneTree.tsx`) | Builds nodes from `scene.pointclouds/measurements/volumes/profiles/annotations.children`; subscribes to add/remove events (`LayersPanel.tsx:36-64`) | Eye toggles object visibility; selecting a profile opens the profile panel (`:245-252`) | Group eye toggles all children (`:198-208`) | `useSceneVersion` captures `viewer.scene` once (`:50-64`) and never listens to `scene_changed`; after `viewer.setScene` the tree stays subscribed to the old scene. Annotation removal emits no event (D3) | PARTIAL | source trace; `tests/browser/ui.spec.ts` scene-swap counts (existing) |
| Object selection (canvas) | None | `InputHandler` only selects objects that registered a `select` listener (`InputHandler.ts:447-462`, `708-740`); no `Measure`/`Profile`/`Volume` adds one; `registerInteractiveObject` is never called | Scene-tree selection is React-local and populates the inspector | Right click / empty click calls `deselectAll` | Clicking a measurement/profile/volume in the canvas cannot select it; the TransformationTool listens to `selection_changed` (`TransformationTool.ts:41-51`) and therefore never receives a selection | UNSUPPORTED | grep over `src`; source trace |
| Transformation tool | No toolbar/panel entry | `TransformationTool` constructed and rendered (`viewer.ts:337`, `StandardRenderer.ts:97`, `EDLRenderer.ts:284-286`) | Handles would render for exactly one selection (`TransformationTool.ts:684-696`) | `setActiveHandle(null)` on drop; `scene.visible=false` with no selection | Requires `InputHandler.selection`; unreachable because nothing is selectable; `Measure` has no `boundingBox`, so a hypothetical selection would throw in `update` (`TransformationTool.ts:696`) | LEGACY / UNREACHABLE | source trace |
| Delete key / remove-all | Delete key; Measurements → Remove all (trash) (`FloatingToolbar.tsx:424`); clipping → Remove all clips (`:476`) | `InputHandler` dispatches `delete` (`InputHandler.ts:270-279`); `Scene.removeAllMeasurements` (`Scene.ts:405-417`); `Scene.removeAllClipVolumes` (`:419-428`) | Remove-all clears measurements, profiles and volumes, or clip volumes | — | No listener for the `delete` event in `src`; Delete is a no-op (selection is also empty). Remove-all includes profiles/volumes and does not dispose their GPU resources (D13) | FAIL (Delete) / PARTIAL (clear) | grep `type: 'delete'`; source trace |
| Multiple clouds | Scene tree point-cloud nodes; profile panel aggregates all visible clouds | `Scene.addPointCloud`/`removePointCloud` (`Scene.ts:180-220`); profile `addPoints` keyed per cloud (`profile.ts:1055-1108`) | Profile chart unions batches from every visible cloud; hover card reports `pointcloudName` (`profile.ts:611-622`); property panel edits the selected cloud | Removing a cloud disposes it (`Scene.ts:196-220`) | `ProfileWindowController` listens only to `pointcloud_added` (`profile.ts:1277-1278`), not `pointcloud_removed`; removed cloud data remains in the chart until a marker edit/recompute (D7) | PASS (add/sample) / PARTIAL (removal) | source trace |
| Scene switching | API only (`viewer.setScene`; no UI control) | `viewer.setScene` (`viewer.ts:459-517`): cancels insertions, swaps scene, dispatches `scene_changed`, re-parents annotation DOM; tools react individually | New scene becomes active; `InputHandler`, controls and clipping tool switch; annotation DOM is re-appended | Old scene listeners are detached by participating tools | `ProfileTool` keeps old profile meshes and never adds profiles already present in the new scene (D6); controller keeps old requests/profile; LayersPanel stays bound to old scene; `document.querySelectorAll('.annotation')` wipes annotation DOM belonging to every viewer on the page (`viewer.ts:480`) | FAIL (profiles/UI) / PARTIAL otherwise | `/tmp/profile-scene-audit.ts` |
| Inspector / property panel | Scene tree selection → inspector; point-cloud tab (`LayersPanel.tsx:270-290`) | `SelectedObjectInspector` (`SelectedObjectInspector.tsx`); `PointCloudPropertyPanel` (`PointCloudPropertyPanel.tsx`) | Measure point coordinates/attributes, volume size, annotation title/description render; point cloud size/shape/attribute/gradient/opacity changes apply through material setters | Delete button; deselect close | Profile selection has no delete branch (D10). Property panel does not subscribe to `material_property_changed`, so external/toolbar changes leave sliders stale; it offers `normal`/`gps-time` even when the cloud lacks them (D15) | PARTIAL | source trace; `tests/react/selected-object-inspector.test.tsx` |

## Object lifecycle traces

### Profile insertion and removal

1. `ProfileTool.startInsertion` creates `Profile_<n>`, dispatches `start_inserting_profile` (which cancels other insertions), adds the profile to the overlay scene, and adds a placeholder marker at the origin (`ProfileTool.ts:60-72`, `126-131`).
2. The placeholder is registered with `InputHandler.startDragging`; `Profile.addMarker`'s `drag` listener intersects the point cloud and calls `setPosition`, which dispatches `marker_moved` and `Profile.update` (`Profile.ts:110-147`, `207-218`).
3. A left `mouseup` adds a clone of the trailing point, starts dragging the clone, and sets width from the camera distance on the first click (`ProfileTool.ts:78-94`). A right `mouseup` calls `cancel.callback`, which removes the trailing preview marker and dispatches `insertion_ended {complete: points.length >= 2}` (`:102-120`). The profile itself stays registered.
4. `Scene.addProfile` pushes to `scene.profiles` and dispatches `profile_added`; `ProfileTool.onAdd` adds the object to the overlay scene (`Scene.ts:384-391`, `ProfileTool.ts:33-34`).
5. `Scene.removeProfile` splices and dispatches `profile_removed`; `ProfileTool.onRemove` removes the overlay object (`Scene.ts:393-403`, `ProfileTool.ts:33`). No geometry/material disposal occurs (D13); no controller notification occurs (D7).
6. One-click/aborted insertion: in React, `trackPendingInsertion` removes an incomplete profile on `insertion_ended complete:false` (`FloatingToolbar.tsx:230-252`). Direct API consumers get no cleanup (D12).

### Profile window request lifecycle

1. Selecting/inserting a profile sets `store.profileTarget`; `ProfileViewer` calls `controller.setProfile(profile)` (`ProfileViewer.tsx:200-207`).
2. `setProfile` swaps `marker_moved`/`marker_added`/`marker_removed`/`width_changed` listeners and calls `recompute` (`profile.ts:1407-1425`).
3. `recompute` calls `reset` (cancels prior requests, clears window data and projected box), then opens one `ProfileRequest` per visible cloud. `onProgress` adds each returned `ProfileData.segments[*].points` to the window (`profile.ts:1427-1503`).
4. `reset` cancels requests only when `this.profile` is set; `destroy` cancels and clears them (`:1432-1436`, `1394-1397`).
5. Threshold handling calls `finishLevelThenCancel`, which drops controller references without calling `request.cancel()` (D8); the `ProfileRequest` remains in `pointcloud.profileRequests` and continues to be updated by `updatePointClouds` (`Potree_update_visibility.ts:55-66`).

### Annotation lifecycle

1. `new Annotation(args)` builds the DOM subtree and action buttons; `AnnotationTool.startInsertion` immediately registers it through `scene.annotations.add` and adds a temporary marker mesh to `viewer.scene.scene` (`AnnotationTool.ts:33-42`, `90-123`).
2. `add` sets `parent`, walks descendants, and dispatches `annotation_added` for every descendant to the new ancestors; the viewer appends each annotation DOM element and the map adds a feature (`Annotation.ts:545-565`, `viewer.ts:489-507`, `map.ts:422`).
3. Dragging the marker updates `annotation.position` only when the point-cloud intersection succeeds (`AnnotationTool.ts:82-103`). Left `mouseup` finishes; right/`cancel_insertions` removes the annotation and temporary mesh (`:56-79`).
4. `remove` recursively removes children, calls `dispose`, filters the child array, and clears `parent` (`Annotation.ts:579-586`). It does not dispatch `annotation_removed` (D3); `dispose` removes the DOM and camera marker but not handles (D14).
5. `updateAnnotations` recomputes bounds, creates/hides the camera-position marker, and positions DOM from `position + offset` every frame (`viewer.ts:1842-2000`).

### Scene switching

`viewer.setScene` cancels insertions, drops the input drag, assigns the new scene, dispatches `scene_changed {oldScene, scene}`, then globally removes `.annotation` DOM and re-appends the new scene's annotation DOM (`viewer.ts:459-517`). `InputHandler`, clipping tool, profile controller and toolbar react through their own listeners; `ProfileTool.onSceneChange` only swaps `profile_added`/`profile_removed` listeners (`ProfileTool.ts:50-58`) and never synchronises overlay contents. `LayersPanel`'s `useSceneVersion` effect captures the scene and has no `scene_changed` dependency (`LayersPanel.tsx:50-64`).

## Defects

### D1 — “Point of View” creates an annotation with no camera position/target, so it can never restore the viewpoint

- **Severity:** High (the advertised POV feature is a no-op).
- **Where:** `src/core/tools/AnnotationTool.ts:30-42`; callers `src/react/FloatingToolbar.tsx:282-289`.
- **Root cause:** `startInsertion` constructs `Annotation` with only a hard-coded `position` and spread args. `FloatingToolbar` passes only `{ title: 'Point of View' }`; no `cameraPosition`, `cameraTarget`, or `radius` is captured. `hasView()` requires one of those (`Annotation.ts:664-668`), `moveHere` returns early without it (`:671-672`), and `updateAnnotations` never creates a camera marker (`viewer.ts:1864-1906`).
- **Repro:** Start POV, click anywhere, then click its title. Expected: camera animates to the saved viewpoint. Actual: `hasView() === false`, no marker, click only opens the description.
- **Observed:** `/tmp/annotation-audit.ts` → `hasView after insertion false cameraPosition null cameraTarget null`.
- **Minimal fix:** in `AnnotationTool.startInsertion` (or a dedicated `startViewpointInsertion`), snapshot `viewer.scene.view.position`, `view.getPivot()`/active-camera target and (optionally) `view.radius`, and pass them as `cameraPosition`/`cameraTarget`/`radius`. On finish, recompute the target from the placed annotation position if desired.

### D2 — Insertion tools accept clicks that never hit a point cloud (annotation demo coordinates, profile origin)

- **Severity:** High for arbitrary datasets (the placed object can be kilometres away from the click).
- **Where:** `src/core/tools/AnnotationTool.ts:33-38` (default `[589748.270, 231444.540, 753.675]`), `:86-101` (only updates on a successful intersection); `src/core/tools/ProfileTool.ts:126` (first marker at `0,0,0`), `:80-87` (first-click width uses that point), `src/core/tools/Profile.ts:110-147` (drag updates only on a hit).
- **Root cause:** Annotations are added to the scene before placement, and `drag` only calls `annotation.position.copy(I.location)` when `Utils.getMousePointCloudIntersection` returns a hit; finish does not reject a never-placed annotation. Profiles start their first marker at the origin and only move it on a successful drag, so a background click commits origin points and the first width is computed from the camera distance to the origin. With a differently offset cloud, both defaults are outside the dataset.
- **Repro:** Start an annotation (or a profile), move/click over empty sky (no point-cloud intersection), then inspect `scene.annotations.children[0].position` / `scene.profiles[last].points`. Expected: click ignored or object placed at the camera/ground. Actual: annotation keeps the fixed demo coordinate; profile points and width are derived from the origin.
- **Observed:** `/tmp/annotation-audit.ts` → `insertion default position 589748.27,231444.54,753.675`; `hasView false`. Profile origin path is source-traced (`ProfileTool.ts:126`).
- **Minimal fix:** for annotations, start with `position: null`, track whether the drag received an intersection, and on finish remove the annotation (or place it at `scene.estimateHeightAt(view.position)`/projected ground point) when no intersection occurred; do not add it to `scene.annotations` until the first intersection or finish. For profiles, ignore a left-click commit when the preview marker never received a point-cloud intersection, and compute width from the first successfully positioned marker rather than the origin.

### D3 — Annotation deletion emits no `annotation_removed`; scene tree and map stay stale

- **Severity:** Medium (deleted annotations remain listed / remain as map features).
- **Where:** `src/core/tools/Annotation.ts:579-595` (`remove`/`removeAllChildren`); consumers `src/react/panels/LayersPanel.tsx:57-62`, `src/viewer/map.ts:422`; `src/core/Scene.ts:492-496`.
- **Root cause:** `add` dispatches `annotation_added` (`Annotation.ts:545-565`) but `remove` never dispatches `annotation_removed`. LayersPanel subscribes to `annotation_removed` and the map has no removal handling at all. A deletion triggered by Escape insertion cleanup or `Scene.removeAnnotation` therefore does not bump `sceneVersion`. (Deleting from the inspector happens to re-render because `onDeselect` changes React state, which masks it in that path.)
- **Repro:** Open the Layers drawer, start an annotation, press Escape (React `PotreeViewer.tsx:53-68` calls `cancelInsertions`), then look at the Annotations group. Expected: it disappears. Actual: the disposed annotation stays in the tree until another scene event or panel remount.
- **Observed:** `/tmp/annotation-audit.ts` → after `root.remove(a)`: `children 2 removed events 0`.
- **Minimal fix:** in `Annotation.remove`, dispatch `{type:'annotation_removed', annotation}` (and for each disposed descendant) before/after filtering; add the same event to `Scene.removeAnnotation`; have `map.ts` remove the corresponding feature on that event.

### D4 — The React profile panel renders through a hidden 300×200 render area; chart is undersized and mouse interaction is dead

- **Severity:** High for profile UX (hover point inspector, wheel zoom, drag pan and resize all target the hidden node).
- **Where:** `src/react/ProfileViewer.tsx:99-123` (creates `new ProfileWindow(viewer)` with no container, then moves only `renderer.domElement` into the panel); `src/viewer/profile.ts:450` (`renderArea` is the window's internal canvas), `647-648`/`683-684` (mouse/wheel listeners bound to `renderArea`), `1155-1158` and `1202-1210` (sizes from `renderArea.clientWidth || 300`), `1136-1143` (`show()` never called by the React panel).
- **Root cause:** The window root is `display:none` until `show()`, and React never calls `show()`. Its internal `renderArea` therefore has `clientWidth/clientHeight = 0`; render falls back to 300×200. `renderer.setSize(300,200)` resets the canvas CSS size to 300×200 and overrides the panel's 100% style. `initListeners` attached `mousemove`/`wheel`/`mousedown` to that hidden node, not to the React canvas container.
- **Repro:** Open the height-profile panel with seeded points; measure the canvas bitmap/CSS box (expected to fill the panel) and hover over a point (expected `point_selected` card). Actual: 300×200 canvas in the panel corner; no hover/selection/pan events.
- **Expected:** canvas fills the panel, axes and points align, and hover/selection/zoom work. **Actual:** fixed 300×200 chart and dead pointer interaction in React.
- **Minimal fix:** construct the panel-owned window with the mounted panel container (`new ProfileWindow(viewer, canvasContainerRef.current)`) after the ref exists, or add a `setRenderArea(el)` method that detaches/rebinds the `mousedown`/`mouseup`/`mousemove`/`wheel` listeners and calls `updateScales()`/`render()`. For a borrowed `loadGUI` window, either use a dedicated panel window or perform that rewire on mount/unmount.

### D5 — “Fit view” button has no effect because `autoFit` is only consumed when new points arrive

- **Severity:** Medium.
- **Where:** `src/react/ProfileViewer.tsx:232-238`; consumption only in `src/viewer/profile.ts:1082-1097`; render path `:1202-1238`.
- **Root cause:** the handler sets `pw.autoFit = true; pw.autoFitEnabled = true; pw.render()`. `render()`/`requestScaleUpdate()`/`updateScales()` never inspect `autoFit`; only `addPoints()` recomputes scale/center. No new points are sent by clicking Fit.
- **Repro:** rotate or pan the profile, then click Fit. Expected: `projectedBox` re-fitted. Actual: no visual change until a marker edit triggers recompute/new points.
- **Minimal fix:** extract the `autoFit` block (`profile.ts:1082-1097`) into `fitToContents()` and call it from the Fit handler (or from `render()` when `autoFit` is set), then reset the flag only after applying it.

### D6 — `ProfileTool` does not synchronise its overlay on `setScene`

- **Severity:** High for API scene switching.
- **Where:** `src/core/tools/ProfileTool.ts:50-58` (`onSceneChange` only swaps listener targets), `:26-34` overlay scene ownership; `src/viewer/viewer.ts:459-517`.
- **Root cause:** Profile meshes live in `ProfileTool.scene`, fed only by `profile_added`. On scene change, old scene profiles are not removed from the overlay; profiles already present in the new scene never receive `onAdd` because their `profile_added` happened before the listener moved.
- **Repro (stub scenes):** create `scene1` with profile `p1` and `scene2` with `p2`, construct the tool on `scene1`, then `viewer.scene = scene2; dispatch scene_changed`. Expected overlay contains `p2` only. Actual: overlay still contains `p1`; `p2` absent; removing `p1` from the old scene no longer removes its mesh because the old listener was detached.
- **Observed:** `/tmp/profile-scene-audit.ts` → `after scene swap (scene2 has p2): ,Profile_1`; `p1 still in overlay true p2 in overlay false`; after old-scene removal `,Profile_1` still present.
- **Minimal fix:** in `onSceneChange`, detach all current overlay profiles (remove from `this.scene`, optionally dispose per D13), then iterate `e.scene.profiles` calling `this.onAdd({profile})`; keep the current listener swap.

### D7 — Profile window/controller remain bound to stale profiles, clouds and requests across scene changes and cloud removal

- **Severity:** Medium (wrong/stale chart, requests for removed objects, state leak).
- **Where:** `src/viewer/profile.ts:1273-1278` (`_onSceneChanged` only moves `pointcloud_added`), `:1407-1425` (`setProfile` only reacts to explicit calls), `:1427-1437` (`reset` only cancels when `this.profile`), `:552-650` (window point-cloud map). No listener for `profile_removed` or `pointcloud_removed`.
- **Root cause:** Removing a profile (clear/remove-all/API) or a point cloud does not notify the controller/window. `recompute` is triggered only by profile edits and cloud additions. After `viewer.setScene`, the bound profile still belongs to the old scene while new point clouds can trigger a recompute using the old profile's coordinates.
- **Repro:** Open the profile window, then `scene.removePointCloud(cloud)` (or switch scenes) without editing the profile. Expected: chart clears/rebinds. Actual: removed cloud batches remain in `profileWindow.pointclouds` and old profile listeners/requests remain until the window is destroyed or a marker is moved.
- **Minimal fix:** subscribe the controller to `profile_removed`/`pointcloud_removed` and `scene_changed`; on any of them cancel requests, call `profileWindow.reset()`, and `setProfile(null)`/clear `store.profileTarget` when the bound profile is no longer in `viewer.scene.profiles`. In `reset`, cancel regardless of `this.profile` and clear `requests`.

### D8 — `recompute` throttling is dead code and threshold cancellation loses request handles

- **Severity:** Medium (dragging a profile marker resets the chart on every mousemove; in-flight requests cannot be cancelled).
- **Where:** `src/viewer/profile.ts:1463-1473` (sets a future `scheduledRecomputeTime` then immediately sets it to `null`), `:1455-1461` (`finishLevelThenCancel` clears `requests` without `request.cancel()`); `src/core/tools/ProfileRequest.ts:176-189` (only onFinish removes from `pointcloud.profileRequests`), `src/core/rendering/Potree_update_visibility.ts:55-66` (orphaned requests keep being updated).
- **Root cause:** the guard can never throttle two calls in the same 100 ms window because line 1473 nulls the schedule unconditionally; `_timer` is never used. When the point threshold is exceeded, `finishLevelThenCancel()` keeps the requests running but empties the controller array, so later `reset()`/`destroy()` cannot cancel them.
- **Repro (stub controller):** call `recompute()` twice synchronously. Expected: one reset under the 100 ms gate. Actual: two resets.
- **Observed:** `/tmp/profile-throttle-audit.ts` → `recompute calls in same tick: resets = 2 (throttle expected 1)`.
- **Minimal fix:** set `this.scheduledRecomputeTime = Date.now() + 100` and schedule the deferred call without nulling it in the same branch (clear it inside the timer callback); after thresholding, retain the request array and either let `onFinish` remove entries or call `request.cancel()` when dropping them.

### D9 — Canvas object selection, the transformation tool and the Delete key are unreachable

- **Severity:** Medium (three advertised scene-editing capabilities cannot be used).
- **Where:** `src/core/navigation/InputHandler.ts:447-462` (selection requires an object `select` listener), `:708-740` (`getHoveredElements` only considers nodes with `select`/`deselect` listeners), `:270-279` (`delete` event); `src/core/tools/TransformationTool.ts:41-51` (listens to `selection_changed`); no `registerInteractiveObject` call anywhere in `src`.
- **Root cause:** `Measure`, `Volume` and `Profile` never add `select`/`deselect` listeners, and no code calls `registerInteractiveObject`. Therefore `InputHandler.selection` stays empty; the transformation tool's handles never show; the Delete branch (`selection.length > 0`) never fires, and no listener consumes `delete` even if it did.
- **Repro:** click a measurement marker or a profile sphere in the viewport, press Delete, open the scene tree. Expected: object selected, transform handles visible, Delete removes it. Actual: nothing selected, no handles, Delete does nothing.
- **Minimal fix:** implement the missing selection contract (add `select`/`deselect` listeners or register interactive objects in `Measure`/`Volume`/`Profile`/`Annotation`), and add a viewer/input listener that removes each selected object via the appropriate `scene.remove*` call. If the transform tool is not intended to ship, remove its construction/render path instead of leaving a silently dead feature.

### D10 — Individual profile deletion is a no-op in the inspector

- **Severity:** Medium (users can only remove profiles through “Remove all measurements”, which also deletes volumes).
- **Where:** `src/react/SelectedObjectInspector.tsx:29-33` (recognises Measure/Volume/Annotation), `:57-66` (`handleDelete` has no Profile branch); profile nodes/selection `src/react/panels/LayersPanel.tsx:116-122`, `245-252`; inspector delete button rendered for any non-cloud selection (`LayersPanel.tsx:277-290`).
- **Root cause:** `Profile` is not imported or handled. `handleDelete` is a no-op for a selected profile, then `onDeselect` hides the inspector.
- **Repro:** select a profile in the scene tree, click “Xóa đối tượng”. Expected: profile removed from scene and overlay. Actual: profile remains in scene/profiles/overlay, tree still lists it.
- **Minimal fix:** import `Profile`, add `else if (object instanceof Profile) viewer.scene.removeProfile(object)`, and clear `store.profileTarget` when it equals the removed profile. Add a profile-specific inspector summary if desired.

### D11 — Annotation serialization/visibility gaps: view radius is lost, null position crashes save, `showAnnotations` is dead

- **Severity:** Medium.
- **Where:** `src/viewer/SaveProject.ts:136-159` (writes `radius`; unguarded `annotation.position.toArray()` at `:142`); `src/viewer/LoadProject.ts:217-232` (does not pass `radius`); `src/viewer/viewer.ts:756-765` (`setShowAnnotations`/`getShowAnnotations`), `:1842-2000` (no flag read); `src/core/tools/Annotation.ts:67-74` (position may be null).
- **Root cause (three linked gaps):**
  1. `loadAnnotationItem` passes `position`, `title`, `link`, `cameraPosition`, `cameraTarget` but not `radius`, so a radius-only viewpoint saved by `SaveProject` becomes `hasView() === false` after load.
  2. `createAnnotationData` calls `annotation.position.toArray()` without a null guard (`SaveProject.ts:142`), and `updateAnnotations` calls `annotation.position.clone()` (`viewer.ts:1916`); `Annotation` explicitly allows `position: null` (`Annotation.ts:67-74`), so such a scene both throws while saving and throws on every rendered frame.
  3. `showAnnotations` is stored and exposed but `updateAnnotations` never consults it; hiding all annotations through the API leaves the DOM and camera markers visible.
- **Repro:** `/tmp/save-roundtrip.ts` → saved `radius 42`, restored `radius undefined`; saving an annotation constructed without `position` → `Cannot read properties of null (reading 'toArray')`.
- **Expected:** radius round-trips; null-position annotations are skipped or defaulted; `setShowAnnotations(false)` hides annotations. **Actual:** radius lost, save throws, API flag has no effect.
- **Minimal fix:** pass `radius: item.radius` in `loadAnnotationItem`; guard `position` in `createAnnotationData` (`annotation.position ? annotation.position.toArray() : null`) and in `updateAnnotations` (`if (!annotation.position) return false` / use bounds); in `updateAnnotations`, early-return per annotation when `this.showAnnotations === false` (and dispatch `show_annotations_changed` handling).

### D12 — Direct `ProfileTool` cancellation leaves an incomplete profile registered

- **Severity:** Low–Medium (API/legacy consumers, empty profiles in save/export).
- **Where:** `src/core/tools/ProfileTool.ts:102-121`; cleanup only in React `src/react/FloatingToolbar.tsx:230-252`.
- **Root cause:** `cancel.callback` dispatches `insertion_ended {complete:false}` but does not remove the profile from `scene.profiles`. `ProfileTool` has no `insertion_ended` listener; only the React toolbar listens. A consumer using `viewer.profileTool.startInsertion()` directly (the vanilla toolbar has no profile action) is left with a 0/1-point profile.
- **Repro:** `viewer.profileTool.startInsertion()`; dispatch `cancel_insertions` without React; inspect `scene.profiles`. Expected: empty profile removed. Actual: profile remains with fewer than 2 points.
- **Minimal fix:** in `cancel.callback`, when `profile.points.length < 2`, remove it from `viewer.scene.profiles` and from the overlay scene (or have `Scene.addProfile` only commit at completion). Then dispatch the completion event for observers.

### D13 — Viewer destroy does not detach tool listeners; profile/measurement/volume removal does not dispose GPU resources

- **Severity:** Low–Medium (leaks across add/remove cycles and viewer teardown; post-destroy render callbacks on a disposed renderer).
- **Where:** `src/core/tools/ProfileTool.ts:42-47` (viewer `update`/`render.pass.perspective_overlay`/`scene_changed` + scene events; no `destroy`); `src/viewer/viewer.ts:1525-1531` (only profile window/controller destroyed), `:1562-1570` (renderer disposed); `src/core/Scene.ts:372-382`, `393-403`, `305-316` (no `dispose` call); `Measure`/`Profile`/`Volume` have no `dispose` methods.
- **Root cause:** removed tool objects are detached from scenes but their geometries/materials are never disposed, so WebGL buffers/textures live until context loss. `ProfileTool` keeps viewer `update`/`render.pass.perspective_overlay`/`scene_changed` listeners after `destroy`; the profile render listener would call a disposed renderer if anything dispatches `render.pass.perspective_overlay` again.
- **Repro:** add/remove 100 profiles or measurements and watch WebGL resource counts; or call `viewer.destroy()` and re-dispatch `update`/`render.pass.perspective_overlay`. Expected: resources freed and listeners gone. Actual: resources retained; profile overlay still tries to render.
- **Minimal fix:** add `dispose()` to `Profile`/`Measure`/`Volume` (dispose geometry/material, reuse where safe) and call it from `Scene.remove*`; add `ProfileTool.destroy()`/`AnnotationTool.destroy()` removing viewer and scene listeners, and call them from `viewer.destroy`.

### D14 — Annotation handle lifecycle leaks (installed handles are never removed)

- **Severity:** Low (feature currently not installed by any UI path). Becomes a real leak if `installHandles` is wired.
- **Where:** `src/core/tools/Annotation.ts:285-435` (adds handle DOM and one viewer `update` listener), `:437-441` (`removeHandles` exists), `:711-721` (`dispose` ignores handles); `Annotation.remove` (`:579-586`) does not receive the viewer.
- **Root cause:** `dispose` has no viewer reference and never calls `removeHandles`; the handles `<div>` stays in `viewer.renderArea` and the update callback keeps the annotation alive after deletion.
- **Repro:** `annotation.installHandles(viewerStub); annotation.dispose();` → handle DOM remains connected, viewer still has the update listener.
- **Observed:** `/tmp/annotation-audit.ts` → `after dispose: handles dom attached true update listeners removed 0 handles still set true`.
- **Minimal fix:** store the viewer in `installHandles` (`this._handleViewer = viewer`), and in `dispose` call `this.removeHandles(this._handleViewer)` (and in `Annotation.remove` before dispose). Also remove the document `mousedown` description-close listener when the description closes/disposes.

### D15 — Point-cloud property panel can go stale and offers attributes the cloud does not have

- **Severity:** Low (misleading controls / no error handling).
- **Where:** `src/react/PointCloudPropertyPanel.tsx:38-55` (sync only on `[pointcloud, material]`), `:29-36` (`COLOR_MODES` always includes `normal`, `gps-time`), `:86-90`; supported-attribute gating exists only in `FloatingToolbar.tsx:206-218`.
- **Root cause:** the panel never subscribes to `material_property_changed`, although `PointCloudMaterial` dispatches it for every setter (e.g. `PointCloudMaterial.ts:748-752`). Attribute choices bypass `supportsDisplayAttribute`, so selecting `normal`/`gps-time` on a cloud lacking them sets `activeAttributeName` to an unavailable attribute.
- **Repro:** change RGB → elevation from the toolbar or another panel, or open the panel on a cloud without normals and choose “Pháp tuyến”. Expected: sliders follow external changes; unavailable options disabled. Actual: panel shows stale values; an unsupported attribute can be selected.
- **Minimal fix:** subscribe to `material_property_changed` in the effect (cleanup on unmount) and disable/filter `COLOR_MODES` with `supportsDisplayAttribute` (or a local equivalent).

## Supported vs legacy/unavailable

**Supported and exercised**

- Profile point extraction: ground distance, cumulative mileage, width cut-plane acceptance, elevation preservation, world export offsets (`/tmp/profile-audit.ts`, 48 existing tests passing).
- Profile chart/export data path: CSV/DXF/LAS blobs; display-unit relabelling; window/controller destroy idempotence (`tests/react/profile-window.test.ts`).
- Annotation title/description inline editing, escape-to-blur (`tests/core/annotation-editing.test.ts`).
- Annotation position/target/offset save→load round trip (`/tmp/save-roundtrip.ts`).
- Scene tree listing and eye visibility for measurements/volumes/profiles/annotations; point cloud property setters dispatch material changes.
- Multiple-cloud profile sampling and selected-point metadata (source trace; existing browser spec covers `numPoints > 0`).

**Partial / broken**

- Profile insertion in React works, but aborted/direct-API profiles leak (D12) and scene swaps corrupt the overlay (D6).
- Profile window renders data, but the React chart uses a hidden 300×200 area and has dead pointer interaction (D4); Fit is a no-op (D5); controller state is stale after scene/cloud removal (D7).
- Annotation creation/editing/visibility work on the happy path, but placement defaults to demo coordinates (D2), deletion emits no event (D3), POV capture is absent (D1), and save/load has gaps (D11).
- Scene tree works at rest but remains bound to the old scene after `viewer.setScene` and does not react to annotation removal (D3/D6).

**Legacy / unavailable (no working UI path)**

- Profile width editing (only API/automatic first-click width).
- Annotation offset drag handles (`installHandles` never called; D14).
- Canvas object selection and the entire transformation tool (`registerInteractiveObject`/`select` listeners absent; D9).
- Delete key (`delete` event has no listener; D9).
- Point-of-view creation as a viewpoint (D1).
- Vanilla toolbar profile/annotation actions (only React exposes them).

## Independent checks and outputs

All harnesses are outside the repo; the repo’s source/package/git state was not modified.

```text
$ npx vitest run tests/core/profile-request.test.ts tests/core/gis-math.test.ts tests/core/profile-sync.test.ts \
    tests/core/annotation-editing.test.ts tests/react/profile-window.test.ts tests/react/cleanup-insertions.test.ts \
    tests/react/selected-object-inspector.test.tsx
 Test Files  7 passed (7)
      Tests  48 passed (48)
```

```text
$ npx tsc --noEmit
exit=0
```

```text
$ npx vite-node /tmp/profile-audit.ts
segments 2 lengths 50.000000,10.000000 cumulativeExpected 60
accepted indices [ 0, 1, 2 ] expected [0,1,2]
mileage 5.0000,5.0000,5.0000 expected 5
elevations kept 12,12,12
chart x,y,z local 1.00,2.00,303.00,4.00,5.00,306.00
world x,y,z 1001.00,2002.00,303.00,1004.00,2005.00,306.00 expected 1001,2002,303,...
strip center 15.00,20.00,10.00 across 0.800,-0.600,0.000
horizontal length 50.000
PROFILE MATH OK
```

Interpretation: a `(0,0,10)→(30,40,15)` segment has ground length `50` (the 5 m rise is ignored); points with perpendicular offsets ±1.99 are accepted while ±2.01 are rejected for `width=4`; a node beyond the segment end is rejected; mileage for a point 5 m along the segment is `5`; a point-cloud translation `(1000,2000,300)` leaves chart X/Y at `1,2` but maps elevation `3→303`, and true-position export maps `1,2,3→1001,2002,303`.

```text
$ npx vite-node /tmp/annotation-audit.ts
children after add 3 removed events 0
after remove(a): children 2 removed events 0 a.parent null
after removeAllChildren: children 0 titles
insertion default position 589748.27,231444.54,753.675
hasView after insertion false cameraPosition null cameraTarget null
handles installed true dom attached true update listeners added 1
after dispose: handles dom attached true update listeners removed 0 handles still set true
four children after removeAllChildren 0
```

```text
$ npx vite-node /tmp/profile-scene-audit.ts
after construct (scene1 has p1): ,Profile_1
after scene swap (scene2 has p2): ,Profile_1
p1 still in overlay true p2 in overlay false
after removing p2 from active scene: ,Profile_1
after removing p1 from old scene: ,Profile_1
```

```text
$ npx vite-node /tmp/save-roundtrip.ts
saved radius 42 camera [ 110, 210, 320 ] offset [ 1.5, -2.5, 0.25 ]
restored title viewpoint position [ 100, 200, 300 ] offset [ 1.5, -2.5, 0.25 ]
restored cameraPosition [ 110, 210, 320 ] cameraTarget [ 100, 200, 300 ]
restored radius undefined hasView true
save with null position throws: Cannot read properties of null (reading 'toArray')
```

```text
$ npx vite-node /tmp/profile-throttle-audit.ts
recompute calls in same tick: resets = 2 (throttle expected 1)
with future schedule: resets = 2 scheduled still true
next call after clearing schedule: resets = 3
```

## Blocked items

- No browser or Vite server was started (task restriction), so the profile-panel pixel sizing, hover/pan/wheel interaction, fit-view behavior, transformation handles and scene-switch visuals were source-traced rather than visually observed.
- Scene switching is API-only; it was exercised with two real `Scene` instances and a stub viewer, not through a UI control.
- No production point-cloud dataset was loaded; profile math uses synthetic known points and the existing core tests. The translation-only offset convention is therefore covered; rotated/scaled cloud transforms remain unverified and are flagged as an inference caveat.
- The React profile panel’s hidden-render-area defect (D4) is derived from DOM construction and layout APIs; it could not be measured in a real browser under this audit’s constraints.
