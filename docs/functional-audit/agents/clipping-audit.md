# Volume / clipping / georeferenced-coordinate audit

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, HEAD `914f74b2`.
Audit method: static read + throwaway `vite-node` scripts in `/tmp/clipaudit` (three.js + jsdom stubs), plus `npm run typecheck` and `npx vitest run tests/core/{visibility,clip-gpu-parity}.test.ts`. No browser/Vite server started; no source edited.

**Working-tree caveat.** During the audit, uncommitted edits appeared in
`src/core/rendering/Potree_update_visibility.ts` and `src/core/tools/ScreenBoxSelectTool.ts`
(mtime 16:32, not made by this audit). They fix the two georeference defects below.
All line numbers are the current working-tree lines; the HEAD-only behaviour is marked.
At HEAD both files still contain the bugs. Other uncommitted edits appeared later in the audit
(`Measure.ts`, `MeasuringTool.ts`, `Utils.ts` circumcircle guards, `viewer/ui/FloatingToolbar.ts`
Escape handler, `tests/core/measure.test.ts`); they do not touch clipping except that the vanilla
toolbar line moved to 188, where `{ type: 'BoxVolume' }` is still passed. Re-check line numbers before patching.

## 1. Transform derivation (node AABB vs clip box)

Three spaces are involved:

| quantity | space | definition |
|---|---|---|
| node AABB `node.boundingBox` | **cloud space** | `PointCloudOctreeNode.getBoundingBox()` returns `geometryNode.boundingBox`; the octree frustum (`frustum = proj * view * pointcloud.matrixWorld`) and `node.getBoundingBox()` are both cloud space |
| `clipBox.inverse` | **world -> [-0.5,0.5] cube** | `viewer.ts:2269`: `box.matrixWorld.clone().invert()`; volume is in `scene_volume` (identity parent), so this is world space |
| shader `clipBoxes[i] * modelMatrix * position` | point-local -> cube | `pointcloud.vert:842`; `modelMatrix` = `node.sceneNode.matrixWorld` (`PotreeRenderer.ts:817`) |

`sceneNode.position = geometryNode.boundingBox.min` (`PointCloudOctree.ts:259`), so a node-local
buffer point `p` reaches world as `pointcloud.matrixWorld * (boundingBox.min + p)`. The node AABB is
already `boundingBox.min + p`, therefore the equivalent AABB test is:

```
clip = clipBox.inverse * pointcloud.matrixWorld * node.boundingBox
```

Not `clipBox.inverse` alone, and *not* `node.sceneNode.matrix` (that translation is already inside
`node.boundingBox`). With per-cloud scale/rotation in `matrixWorld`, the transform still holds;
`Box3.applyMatrix4` gives a conservative AABB of the transformed box, which is what a culling test needs.

### Numeric check (script `/tmp/clipaudit/check3.ts`, `check5.ts`)

Cloud `boundingBox=[-10,10]^3`, `geometry.offset=(500000,0,0)` -> `position=(500000,0,0)`,
`getBoundingBoxWorld()=[499990..500010]`. Clip volume at world `(500000,0,0)` with scale `20`
(`inverse` maps world 500000 -> 0, world 500010 -> +0.5, local 0 -> -25000).

| transform used | node AABB `[-8,8]^3` mapped | intersects unit cube | `updateVisibility` result |
|---|---|---|---|
| `inverse` only (HEAD) | `[-25000.4,-0.4]` | false | node culled -> 0 nodes |
| `inverse * pointcloud.matrixWorld` | `[-0.4,0.4]` | true | node kept -> 1 node |

Additional checks (correct transform):
`SHOW_INSIDE` outside node -> 0; `HIGHLIGHT` outside node -> 1; two boxes at x=0/x=40,
`SHOW_INSIDE`: node only in A -> ANY 1, ALL 0; node in neither -> ANY 0, HIGHLIGHT 1. Matches shader semantics.

Float32 limit in the shader: the product `inverse * worldMatrix` cancels translations of ~5e5..5e6 in
float32 (ulp 0.03125 m at 5e5, 0.5 m at 5e6), so the GPU clip boundary can differ from the float64 CPU
AABB test by that much at UTM-scale offsets. Not a correctness blocker for a 20 m box, but the crop
polygon code already avoids the same issue with `uCropOffset`; clipping does not.

## 2. Screen-tool depth range (georeferenced cloud)

`PointCloudOctree.boundingBox` is cloud-space. `sceneDepthRange` must union `getBoundingBoxWorld()`.

Check (`/tmp/clipaudit/check4.ts`): camera `(499900,0,400)`, cloud world box `[499990..500010]`,
distance to centre 412.31 m, 20 % screen rect:

| source | depth range | mid | size at mid (perspective, fov 60) |
|---|---|---|---|
| world AABB (fixed) | `[400.18, 424.44]` | 412.31 (== distance) | 169.3 x 95.2 m |
| local `boundingBox` (HEAD) | `[0.1, -120843.4]` | -60421.6 | -24806 x -13954 m |

The HEAD values give a negative depth, a negative scale (mirrored box) and place the volume behind the
camera, so the screen clip cuts nothing / cuts unpredictably.

## 3. Findings table

Status: PASS, FAIL, FIXED-WORKTREE (uncommitted fix verified), RISK, BROWSER-ONLY.

| tool/control | UI entry | engine path | coordinate space | expected | result | status | evidence |
|---|---|---|---|---|---|---|---|
| Clip volume (box) | React FloatingToolbar `clip-volume` (`FloatingToolbar.tsx:259-262`) | `VolumeTool.startInsertion({clip:true})` (`VolumeTool.ts:64`) -> `scene.volumes` -> clip assembly (`viewer.ts:2251-2283`) -> `setClipBoxes` -> shader | world volume; node AABB cloud->world | box highlights/clips cloud | HIGHLIGHT/SHOW_OUTSIDE OK; SHOW_INSIDE node culling only with the worktree patch; edits not invalidating cache (defect 5) | PARTIAL | check3/check5; viewer.ts:2251-2283 |
| Clip volume inserted at origin | same | `BoxVolume` default position (0,0,0), scale (1,1,1) until first drag (`Volume.ts:115-120`) | world | no clip until user drags | under SHOW_INSIDE a 1 m cube at world origin hides the whole georeferenced cloud for the first frame(s) | RISK | `Volume.ts:115-120` |
| Screen clip | React toolbar `clip-screen` (`FloatingToolbar.tsx:267-268`) | `ScreenBoxSelectTool.startInsertion` (`ScreenBoxSelectTool.ts:69`) -> BoxVolume -> clip assembly | world; depth from world AABB | box hugging the cloud depth | depth/size correct after worktree patch; HEAD depth negative | FIXED-WORKTREE | check4 |
| Screen clip, zero drag (click without move) | same | `updateVolume` (`ScreenBoxSelectTool.ts:99-110`) with start==end | world | no clip volume / no-op | `scale.x/y = 0` -> determinant 0 -> `inverse` = all-zero matrix uploaded; every point then tests "inside" (HIGHLIGHT: whole cloud red; SHOW_OUTSIDE: cloud disappears) | FAIL | check7; `viewer.ts:2263-2269` |
| Screen clip, ortho camera | React toolbar `clip-screen` | `Utils.mouseToRay` (`Utils.ts:506-518`) | NDC->ray | ray parallel to ortho view direction | ray skewed 0.64 deg / 0.96 deg at 1200x600; volume centre displaced ~4.5-6.7 m at depth 412 | FAIL | check4 |
| Screen clip, clouds behind camera | same | `sceneDepthRange` (`ScreenBoxSelectTool.ts:21-35`) | view-axis depth | ignore behind-camera cloud | `far > near` also true when both negative -> `max(near,0.01) > far`, negative depth/scale | FAIL (edge) | code read; check4 scenario |
| Polygon clip | React toolbar `clip-polygon` (`FloatingToolbar.tsx:264-265`) | `ClippingTool.startInsertion` (`ClippingTool.ts:68`) -> `PolygonClipVolume.addMarker` -> shader `pointInClipPolygon` | marker NDC + camera view/proj captured at insertion | click-move-click places 3..8 vertices | every vertex after the first is stuck at NDC (0,0): the capture `mouseup` handler starts a new drag, then `InputHandler.onMouseUp` (bubble) drops it and sets `drag = null` | FAIL (P0) | check8/check9 |
| Polygon clip while orbiting | same | controls never disabled (`ClippingTool.ts:158-162` only sets `inputHandler.enabled`) | live camera vs frozen matrices | camera fixed during insertion | OrbitControls still move the camera; markers use live NDC, shader uses frozen `proj/view` -> polygon does not match what was drawn | FAIL | `ClippingTool.ts:158-162` |
| Polygon clip > 8 vertices | same | `ClippingTool.ts:125-131` | NDC | insertion ends cleanly | `cancel.callback()` runs (removes SVG, enables input), then the code still calls `startDragging(markers[last])` -> stale drag on an existing clip vertex, and a later mousemove moves that polygon | FAIL | code read |
| Clip task buttons | React toolbar (`FloatingToolbar.tsx:432-458`) | `viewer.setClipTask` (`viewer.ts:624`) -> `material.clipTask` set at `viewer.ts:2281` | n/a | switch takes effect next frame | `updateVisibility` runs at `viewer.ts:2102`, before materials are set; `markVisibilityDirty()` is consumed that same frame with the old task, then the cache replays -> no visible effect until camera moves | FAIL | `viewer.ts:2102` vs `2251-2283`; check5 cache |
| Clip method buttons | React toolbar (`FloatingToolbar.tsx:461-473`) | `viewer.setClipMethod` (`viewer.ts:637`) | n/a | same | same ordering/caching defect | FAIL | as above |
| Multiple boxes | via clip volumes + profile boxes | `viewer.ts:2251-2273`, `Potree_update_visibility.ts:226-255` | world/cloud | ANY/ALL semantics | CPU culling matches shader for boxes only (check10) | PASS (boxes) | check10 |
| Box + polygon, `SHOW_INSIDE` | clip volume + polygon clip | `Potree_update_visibility.ts:226-255` considers only `clipBoxes`; shader also counts `clipPolygons` (`pointcloud.vert:835-906`) | cloud | keep nodes whose points may be inside any polygon | a node outside all boxes but inside the polygon is culled; its polygon-interior points disappear | FAIL | code read |
| `setClipHighlight` (public API) | none in repo | `PointCloudMaterial.setClipHighlight`; shader excludes highlighted boxes from `clipVolumesCount`; CPU culling counts all | n/a | highlighted boxes do not clip | SHOW_INSIDE culls nodes as if highlighted boxes clip | RISK (latent API) | `PointCloudMaterial.ts:320-324,458-472`; shader 849-862 |
| Remove all clips | React toolbar `clip-remove` (`FloatingToolbar.tsx:270-272`) | `Scene.removeAllClipVolumes` (`Scene.ts:419`) | n/a | full cloud returns | GPU stops clipping, but with `SHOW_INSIDE` the cached `visibleNodes` (computed while clipped) is replayed -> regions stay missing until the camera moves; `clipTask` is not reset | FAIL | `Potree_update_visibility.ts:153-160`; check5 f2/f3 |
| Volume measurement | React toolbar `volume` (`FloatingToolbar.tsx:234-236`) | `VolumeTool.startInsertion` + drag (`VolumeTool.ts:87-104`, `Volume.ts:193-195`) | world position, world scale | box of `depth/5` m, m³ label | position/scale/rotation math correct (rotation stays identity; screen clip sets camera rotation); `getVolume()` correct for unit box and unit sphere | PASS | check6; code read |
| Volume label on clip volumes | none | `Volume.update` hides label when clipped (`Volume.ts:170-176`), `VolumeTool.update` unconditionally re-shows it (`VolumeTool.ts:150-151`) | screen | clip volumes show no volume label | label is visible on clip volumes again every frame | FAIL (cosmetic) | code read |
| SphereVolume with `clip=true` | project load only | viewer filters `v instanceof BoxVolume` (`viewer.ts:2256`) | n/a | sphere clips? | silently ignored; only box volumes and profile boxes participate | RISK | viewer.ts:2256 |
| Escape / tool switch during box or screen insertion | `PotreeViewer.tsx:56-68`, `FloatingToolbar.tsx:145-172`, `cancelInsertions` | `cancel_insertions` -> tool cancel -> `cleanupInsertions` | n/a | insertion removed, listeners restored | works; volume/screen tools restore controls, remove volume and clear `inputHandler.drag` | PASS | code read |
| Escape / tool switch during polygon insertion | same | `ClippingTool.cancel.callback` (`ClippingTool.ts:137-156`) | n/a | SVG removed, input restored | works for Escape/tool switch; but direct `scene.removeAllClipVolumes()` during insertion removes the volume without cancelling the tool -> `inputHandler.enabled` stays false and the SVG stays | PARTIAL | `Scene.ts:419-427`, `ClippingTool.ts:137` |
| `scene.removeAllClipVolumes()` during screen insertion | API only | pending screen volume has `clip=false` | n/a | no effect / clean | pending volume is not removed (OK), no crash | PASS | `ScreenBoxSelectTool.ts:72-77` |
| Camera mode change during clipping | toolbar camera toggle (`viewer.ts:1168`) | clip matrices are world-space, re-evaluated per frame | n/a | clips stay put | boxes unaffected, no crash; screen box placement/ortho skewed (above); polygon mismatch (above) | PARTIAL | code read |
| Vanilla viewer toolbar "Volume Clip Box" | `viewer/ui/FloatingToolbar.ts:182-190` | `VolumeTool.startInsertion({type:'BoxVolume'})` -> `new 'BoxVolume'()` | n/a | create clip volume | `TypeError: args.type is not a constructor`; the call also omits `clip:true` | FAIL | check6 |
| Save/load clip state | SaveProject/LoadProject | `SaveProject.ts:182-193,207-225`; `LoadProject.ts:130-150` | n/a | clips restored | box volumes with `clip` restored; `clipTask`/`clipMethod` not saved; polygon clip volumes not saved at all | FAIL (recovery) | code read |
| Picking with polygon clips | measurement/volume tools, `pickClipped` | `PointCloudOctree.pick` copies `clipBoxes` only (`PointCloudOctree.ts:790-804`) | n/a | pick respects all clipping | polygon clipping is not applied to the pick pass | RISK | code read |
| Georeferenced cloud + clip, HIGHLIGHT/SHOW_OUTSIDE | any volume | shader uses `modelMatrix` (includes offset) | world | correct | shader path has always been world-correct; only CPU culling was broken | PASS | check3 |

## 4. Defects (priority order)

### P0-1 `Potree_update_visibility.ts:226-255` — node culling ignored cloud transform (HEAD; fixed in worktree)
At HEAD: `_cbNodeBounds.copy(box).applyMatrix4(clipBox.inverse)`. Node AABBs are cloud space; clip
inverse is world. Georeferenced cloud at `+500000`: `SHOW_INSIDE` culls *all* nodes, so a clip volume
that should reveal a region hides the whole cloud. Repro: load a cloud with non-zero `geometry.offset`,
add a clip volume over part of it, select "Clip task: show inside".
Worktree fix at lines 234-237 is correct; hoist the world transform out of the box loop to avoid one
`applyMatrix4` per box per node:
```ts
const nodeWorld = _cbNodeBounds.copy(box).applyMatrix4(pointcloud.matrixWorld);
for (const clipBox of clipBoxes) {
  if (_cbClipBounds.copy(nodeWorld).applyMatrix4(clipBox.inverse).intersectsBox(_cbUnitBox)) numIntersecting++;
}
```
Verify: check3/check5 matrix numbers above.

### P0-2 `ScreenBoxSelectTool.ts:13-20` — local bounds used for screen depth (HEAD; fixed in worktree)
HEAD unioned `pointcloud.boundingBox` (local) with world camera math. Worktree uses
`getBoundingBoxWorld()`. Keep the fallback. Verify: check4 numbers (world 400-424 m vs local negative).

### P0-3 `ScreenBoxSelectTool.ts:99-110` + `viewer.ts:2263-2269` — zero-area screen clip corrupts all clipping
A click without drag produces `ndcWidth = ndcHeight = 0` -> `scale=(0,0,z)`; `clip=true`. The
degenerate filter reads `matrixWorld` *before* `updateMatrixWorld()`, so a fresh volume still has
identity `matrixWorld` (det 1 here / det != 0) and is kept; then `invert()` of the singular matrix is
the all-zero matrix (three.js), `setClipBoxes` uploads zeros, and the shader test
`-0.5 <= 0 <= 0.5` is true for every point.
Measured: `before updateMatrixWorld det=1`, `after det=0`, inverse all zeros, point -> `(0,0,0,0)`.
Fix (viewer): update the matrix before the determinant test.
```ts
let clipBoxes = boxes.filter(box => {
  box.updateMatrixWorld();
  return box.matrixWorld.determinant() !== 0;
}).map(...)
```
Fix (tool): ignore a drop whose NDC drag size is ~0 (`volume.visible=false; remove; return`) or clamp
`scale.x/y` to a minimum.

### P0-4 `ClippingTool.ts:111-131` + `Utils`/InputHandler ordering — polygon vertices are never dragged
`insertionCallback` is registered on the canvas with `capture=true` (`ClippingTool.ts:159`).
`InputHandler.onMouseUp` is a bubble listener on the same element (`InputHandler.ts:63`). DOM dispatch
runs target capture listeners first (verified in jsdom: `capture -> bubble`), so the capture handler
creates marker N+1 and calls `startDragging(marker)`; then `InputHandler.onMouseUp` dispatches `drop`
to it and sets `drag = null` (`InputHandler.ts:414-428`). Marker 1 is placed by the mousemove before the
first click; markers 2..N stay at NDC (0,0,0) (check9: marker0 `[0.75,0.5,0]`, marker1 `[0,0,0]`,
`drag=null`). Result: the polygon is degenerate and polygon clipping has no effect.
Minimal patch: defer the drag start until after `InputHandler.onMouseUp`:
```ts
queueMicrotask(() => this.viewer.inputHandler?.startDragging(polyClipVol.markers.at(-1)));
```
and disable `viewer.controls` for the insertion (restore in `cancel.callback`) so the frozen
`viewMatrix/projMatrix` match what the user sees.
Also (same function): after the `> maxPolygonVertices` cancel branch, do not fall through to
`startDragging` (`ClippingTool.ts:125-131`).

### P1-5 `viewer.ts:2102` vs `2251-2283` + `Potree_update_visibility.ts:153-160` — clip edits never invalidate visibility
Clip materials are written after `updatePointClouds()`; `setClipTask/Method` dirty flags are consumed
with the old material, and volume add/remove/transform (`Scene.ts:209/305`, `Volume.clip` setter
`Volume.ts:80-89`, TransformationTool) never call `markVisibilityDirty()`. Measured: `SHOW_INSIDE`
box at x=500000, node at x=500055 -> 0 nodes; move the box onto the node without camera change ->
still 0 (correct: 1); `markVisibilityDirty()` -> 1.
Fix: move clip-box/material assembly before `updatePointClouds`, and mark dirty when the clip signature
(`clipTask`, `clipMethod`, box inverse matrices, polygon marker count) differs from the previous frame,
or from `Volume`/`Scene.addVolume`/`removeVolume`/TransformationTool.
This is a correctness bug, not just performance: nodes culled under an old clip are not re-added after
the clip is moved or removed until the camera moves.

### P1-6 `Potree_update_visibility.ts:226-255` — CPU culling ignores polygon clips and clip highlighting
Shader `insideAny/insideAll` count box **and** polygon volumes (`pointcloud.vert:835-906`), and
highlighted boxes (`clipHighlight`) are excluded from clipping. The CPU check uses `clipBoxes` only.
With `SHOW_INSIDE` + box + polygon, nodes outside the box but inside the polygon are culled and their
points vanish. Fix: skip node-level clip culling when `material.clipPolygons?.length > 0` or when
`clipHighlight` excludes boxes (conservative, GPU still discards per point), or fold the same tests
into the CPU loop.

### P1-7 `Utils.ts:506-518` — `mouseToRay` is wrong for orthographic cameras
`unproject` + `sub(camera.position)` yields a lateral component for ortho. Measured skew 0.64 deg
(400/1200 px) and 0.96 deg (900/1200 px) at 1200x600; screen-clip boxes are displaced by
`depth * tan(skew)` (~4.5-6.7 m at 412 m). Fix:
```ts
if (camera.isOrthographicCamera) {
  const origin = new THREE.Vector3(nx, ny, -1).unproject(camera);
  return new THREE.Ray(origin, camera.getWorldDirection(new THREE.Vector3()));
}
```

### P1-8 `viewer/ui/FloatingToolbar.ts:188` — `new 'BoxVolume'` TypeError
`VolumeTool.startInsertion` does `new args.type()` (`VolumeTool.ts:66-70`). The viewer-owned toolbar
passes the string `'BoxVolume'`, so clicking "Volume Clip Box" throws
`TypeError: args.type is not a constructor` (reproduced) and would not set `clip:true` anyway. Fix:
`startInsertion({ clip: true, name: 'Clip Volume' })` (or pass the class).

### P2-9 `ScreenBoxSelectTool.ts:21-35` — behind-camera guard
`far > near` is true for two negative depths; then `min = max(near, 0.01) > max`, giving negative depth
and negative scale. Fix: `if (!(far > Math.max(near, camera.near ?? 0.01))) return null;` or clamp the
whole range to positive depth.

### P2-10 `SaveProject.ts` / `LoadProject.ts` — clip recovery
`settings` omits `clipTask`/`clipMethod`; `saveProject` serialises `scene.volumes` only, so initialized
`PolygonClipVolume`s (markers, frozen camera) are lost. Restore requires polygon serialisation (view/proj
or camera pose + NDC markers) and loading it into `scene.polygonClipVolumes`.

### P2-11 `VolumeTool.ts:150-151` — clip volume labels re-shown
`Volume.update()` hides `label` when `_clip` is set, but `VolumeTool.update()` sets
`label.visible = true` for every volume with `showVolumeLabel`. Clip volumes created by the toolbar keep
their `m³` label over the clipped region. Fix: `label.visible = volume.showVolumeLabel && !volume.clip`.

### P2-12 `ClippingTool.ts:54-57` — `removeEventListeners(type, listener)` ignores the listener
`EventDispatcher.removeEventListeners(type)` (`EventDispatcher.ts:49-52`) deletes **all** listeners of
that type; the extra argument is silently ignored. Two Viewers sharing one `Scene` (or any other
clip-volume listener) lose their listeners on `setScene`. Fix: use `removeEventListener(type, handler)`.

### P2-13 `PointCloudOctree.ts:194-205` — double transform of `heightMin/heightMax`
`getBoundingBoxWorld()` already applies `matrixWorld`; if `pcoGeometry.tightBoundingBox` is undefined,
`computeTransformedBoundingBox(box, this.matrixWorld)` applies it again. For an offset cloud the
elevation range is shifted by the offset (x2). Fix: use `this.boundingBox` in the fallback branch:
`const box = this.pcoGeometry.tightBoundingBox ?? this.boundingBox;` then transform once.

### P2-14 picking and `SphereVolume`
`PointCloudOctree.pick` (`:790-804`) copies `clipBoxes` but not `clipPolygons`; picking inside a
polygon clip ignores it. `viewer.ts:2256` ignores `SphereVolume` even when `clip=true` (project files can
contain it), so it silently does nothing.

## 5. Could not / not fully testable without a browser
- Actual WebGL shader clipping output (HIGHLIGHT/SHOW_INSIDE/SHOW_OUTSIDE) and the program recompile on
  `num_clipboxes` changes: shader source is rebuilt every draw in `PotreeRenderer.ts:1201-1272`; verified
  by reading, not by GL.
- Screen-box placement/visual box on screen, ortho screen-box displacement, SVG polygon overlay, Escape
  and toolbar interaction; jsdom covers DOM event ordering only.
- TransformationTool drag of a clip volume (selection/handles) and orbit controls interfering with
  polygon insertion.
- The screenshot `docs/functional-audit/screenshots/georef-clip.png` exists in the worktree; it was not
  produced by this audit and is not used as evidence.
- `npm run typecheck` passed after the uncommitted fix. `tests/core/visibility.test.ts` and
  `tests/core/clip-gpu-parity.test.ts` pass (16 tests); neither covers node-level clip culling of
  offset clouds, clip-state cache invalidation, or polygon marker insertion.
