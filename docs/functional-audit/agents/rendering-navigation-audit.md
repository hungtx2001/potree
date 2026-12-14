# Rendering, attributes, navigation and input lifecycle audit

Repo: `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, HEAD `914f74b2`.
Read-only audit: no source, package or git changes. No browser or Vite server was started; no GL output was observed. Throwaway scripts ran from `/tmp/audit` with `vite-node` + `jsdom`.
Checks at the end of the audit (working tree): `npx tsc --noEmit` exit 0; `npx vitest run` = 47 files, 273 passed / 1 failed. The single failure is `tests/react/settings-hq.test.tsx` ("writes the viewer.useHQ renderer switch"): another worker changed `SettingsPanel` to call `viewer.setQuality()`, but the test's mock viewer has no `setQuality`, so the assertion on `viewer.useHQ` fails. This is a test/mock update pending with that working-tree fix, not an audit finding.

Line numbers were checked against the working tree at write time. During this audit other workers added uncommitted edits to 18 files, including fixes for several findings in this report. Each defect below is tagged FIXED / PARTIAL / OPEN against the working tree; original HEAD behaviour is kept as evidence. Line numbers are from the working tree and therefore shift relative to HEAD.

## 1. Control matrix

| Control | UI entry | Engine path | Expected state / output | Status | Evidence |
|---|---|---|---|---|---|
| Point size | Property panel "Kích cỡ điểm" (PointCloudPropertyPanel.tsx:140-153, handler 66-69) | `material.size` -> `uniforms.size` (PointCloudMaterial.ts:752-759) -> `pointcloud.vert:677-713` | `size` uniform changes; point size changes | OK | script: `size=3.5`; shader uses `uniform float size` |
| Min / max point size | Property panel "Min Size" (155-172) | `minSize`/`maxSize` uniforms (PointCloudMaterial.ts:761-790) -> shader clamp 711-712 | point size clamped | OK | script: min=1 max=9; shader `max(minSize,..)`, `min(maxSize,..)` |
| Sizing mode | Property panel "Sizing Type": only FIXED/ADAPTIVE (174-197) | `pointSizeType` setter -> `#define fixed/attenuated/adaptive_point_size` (PointCloudMaterial.ts:280-290) | shader branch actually changes | OK for the two exposed modes; ATTENUATED has no UI | script prints all three defines; enum has ATTENUATED (types.ts:11-15) |
| Point shape | Property panel "Shape": square/circle/paraboloid (199-233) | `shape` -> `#define *_point_shape` (PointCloudMaterial.ts:292-300), fragment shape/depth code (pointcloud.frag:47-92) | output changes | OK for Standard/EDL; **ignored by HQ** (D11) | script prints defines; HQSplatRenderer.ts:180,227 force CIRCLE |
| Point budget | Settings "Point budget" (SettingsPanel.tsx:104-121) | `viewer.setPointBudget` -> `runtime.pointBudget` (viewer.ts:661-667) -> `Potree_update_visibility.ts:221-263` | node count limited | OK | code path; no numeric run needed |
| EDL | Toolbar "edl" (FloatingToolbar.tsx:396-402); Settings EDL (SettingsPanel.tsx:232-245) | `viewer.setEDLEnabled` (viewer.ts:779-791) -> `getPRenderer` (viewer.ts:2331-2354) -> EDLRenderer | renderer swap + EDL pass + material.useEDL | OK | EDLRenderer.ts:203-257, 259-286; `Features.SHADER_EDL` gate |
| HQ splats | Settings "Splat quality (HQ)" (SettingsPanel.tsx:196-212) | `viewer.setQuality` -> `getPRenderer` -> HQSplatRenderer | two-pass splat render | OK except ortho `vRadius` (D1), shape/opacity (D11); toggle leak fixed in working tree (D17) | HQSplatRenderer.ts:145-333; SettingsPanel.tsx:208 |
| Background | Settings background select; API `setBackground` | viewer.ts:550-562 -> renderer clear paths | clear colour / skybox / gradient | OK | StandardRenderer.ts:30-49,62-68; EDLRenderer.ts:118-137; HQSplatRenderer.ts:114-132 |
| RGB / RGBA | Toolbar "rgba" (FloatingToolbar.tsx:396); property panel mode `rgba` (13-21) | `activeAttributeName='rgba'` -> `color_type_rgba` -> `getRGB()` (pointcloud.vert:659-662) | per-point colour | OK when geometry has colour; fallback fixed, button still never disabled (D7) | script: `color_type_rgba`; PointCloudOctree.ts:160-181 |
| Elevation | Toolbar "elevation" (391) / panel | `color_type_elevation` -> `getElevation()` (vert:441-448); `elevationRange` from bounding box (PointCloudOctree.ts:200-205) | elevation gradient | OK | script: define present; shader uses world z |
| Intensity | Toolbar "intensity" (393) / panel | `color_type_intensity` -> `getIntensity()` (vert:419-426); `intensityRange` (viewer.ts:1999-2023) | grey ramp; toolbar disabled if missing | OK in toolbar; property panel does not disable (D7); range defaults only apply when `Infinity` (viewer.ts:2016-2019) | script: define present; `updateMaterialDefaults` |
| Classification | Toolbar "classification" (392), Classification panel | `material.classification` -> `recomputeClassification` LUT (PointCloudMaterial.ts:520-569) -> `getClassification()` + alpha cull (vert:451-457,779-785) | colours/visibility change | OK incl. alpha-0 cull; caveat: absent attribute samples class 0 (D16) | script: class5 alpha=0 after hiding, class6=255 |
| Return number | Toolbar "returns" (400) / panel | `color_type_return_number` -> `getReturnNumber()` (vert:497-507) | returns colour; toolbar disabled if missing | OK; POC 1.x names normalised in working tree (D2 fixed) | script defines; PotreeRenderer.ts:74-92,1233-1256 |
| Number of returns / source id | no React UI; `viewer.setMaterial` only | `color_type_number_of_returns` / `_source_id` (vert:666-678) | colour modes exist | Partly unreachable (no UI); POC 1.x names normalised in working tree | PointCloudMaterial.ts:299-302; POCLoader.ts:19-22 |
| GPS time | Property panel mode `gps-time` (PointCloudPropertyPanel.tsx:20,241-260); no toolbar button | `activeAttributeName='gps-time'` -> sanitized `color_type_gps_time` -> `getGpsTime()` (vert:428-440) | time gradient | Works where geometry has `gps-time`; LAS/LAZ path has none (D14); no toolbar/gating | script: `color_type_gps_time`; LasLazLoader.ts:611-617 vs 458-465 |
| Normals | Toolbar "normals" (401) / panel | `color_type_normal` -> `getNormal()` (vert:565-570) | view-space normal colour | OK where geometry attribute is `normal`; EPT/COPC no normals (D15); legacy `NORMAL_FLOATS` still mis-decoded (D2 partial) | BinaryLoader.ts:114-115; OctreeLoader.ts:110-111 |
| Attribute filters (return / number-of-returns) | Classification panel "Return filters" (ClassificationFilterPanel.tsx:178-232) | viewer ranges -> material uniforms (viewer.ts:2069-2076) -> `#define clip_*` (PotreeRenderer.ts:1233-1256) + shader cull (vert:790-805) | points filtered | OK when define is emitted; UI never disabled if attribute absent; POC 1.x names now normalise to the expected lowercase keys | script/POC evidence |
| Classification visibility | Classification panel checkboxes + All/None/Invert | `setClassificationVisibility` (viewer.ts:862-871) -> material.classification -> LUT alpha | hidden classes culled | OK | script + pointcloud.vert:779-785 |
| Orbit navigation | Toolbar "orbit" (337) | `setControls(orbitControls)` (viewer.ts:510-525) -> OrbitControls.update (227-284) | left drag yaw/pitch, right drag pan, wheel zoom | OK; `enabled` flag and radius clamp fixed in working tree (D8, D9) | script: radius clamps at 1e-6; InputHandler.ts:99 |
| Earth navigation | Toolbar "earth" (338) | EarthControls: drag pivot orbit/pan (29-113), update 216-267 | terrain-pivot navigation | OK; `enabled` not referenced anywhere | EarthControls.ts (no `enabled` occurrences) |
| Flight navigation | Toolbar "flight" (339-352) | FirstPersonControls, `lockElevation=false` (FirstPersonControls.ts:15) | free look + WASD fly | OK; enabled not referenced; `view.radius=3*moveSpeed` each frame (253) | lines 163-264 |
| Helicopter navigation | Toolbar "helicopter" (353-362) | same controller, `lockElevation=true` | level flight | OK; same controls instance, active state refreshed via manual `controls_changed` (349,360) | FirstPersonControls.ts:187-210 |
| Fit to screen | Toolbar "fit" (364) | `viewer.fitToScreen` (1082-1088) -> `zoomTo` -> TWEEN; `controls.stop()` | camera frames cloud bbox | OK with clouds; empty scene moves camera to ~2 units from origin (D19); no-op under Cesium (D4) | script: empty Box3 radius -1 |
| Top/bottom/front/back/left/right | Toolbar 365-370 | viewer.ts:1120-1161 sets yaw/pitch then `fitToScreen` | exact axis views | OK; verified direction vs camera Euler mapping below | script: all 6 match |
| Perspective/orthographic | Toolbar 373-387 | `setCameraMode` (1170-1178); cameraO frustum (2533-2538); renderer ortho uniforms (1352-1362) | switch projection, keep yaw/pitch | Projection switches; highlight fixed in working tree (D3); ortho `vRadius` still wrong (D1) | script/code |
| Fly-to animation | Double-click in Orbit/Earth/FP (`zoomToLocation`), `viewer.zoomTo` | TWEEN on view position/target (viewer.ts:979-1051; controls) | animated framing | Mostly OK; Earth tween not cancellable (D18); concurrent zoomTo tweens not cancelled | EarthControls.ts:157-207 |
| Cesium integration | `Viewer.setCesiumViewer` / CesiumPotreeOverlay | viewer.ts:1394-1433 -> CesiumControls.update (409-500) | Cesium camera drives Potree view | Camera sync works; control handoff/exit broken (D4) | viewer.ts:510-525,1410-1419; CesiumControls.ts:365-376,399-409 |
| Insertion tools (measure/volume/clip/annotation) | Toolbar measurement/clipping groups; `startTool` | FloatingToolbar.tsx:229-320; tool `startInsertion`; `cancel_insertions` | tool starts, completes or cancels; nav suppressed by drag object | Escape fixed in working tree; active highlight still sticks after completion (D12) | MeasuringTool.ts:167-283; VolumeTool.ts:87-137; FloatingToolbar.tsx:573-580,664-668 |
| Project drag & drop | `document.body` drop handler | viewer.ts:1690-1766 | JSON5 project / GPKG loaded | **Fixed** in working tree (D5) | viewer.ts:1720,1727,1747 |
| Controls disabled during a tool | `controls.enabled=false` (ScreenBoxSelectTool.ts:82-83); `controls.enabled=false` (ClippingTool.ts:111,172) | InputHandler dispatch (96-107, 338-424), controls handlers | tool owns input | **Fixed** in working tree: disabled listeners filtered / handlers early-return (D8) | InputHandler.ts:99,107,148,215,302,337,387,567 |
| Resize | ResizeObserver (viewer.ts:1833-1844) + per-frame (2528-2531) | `renderer.setSize`; camera aspect/frustum | canvas matches container | Works; per-frame unconditional canvas resize (D10) | three WebGLRenderer.setSize assigns `canvas.width` unconditionally |
| Destroy while dragging | `Viewer.destroy` (1467-1527) | `cancel_insertions` -> tool cleanup -> `inputHandler.drag=null`; canvas removed | no live tool, no post-destroy events | OK for tool drags (all tools listen to `cancel_insertions`); `InputHandler.destroy()` itself is never called and its inline DOM listeners are not removable | MeasuringTool.ts:226,240, VolumeTool.ts:113,132, AnnotationTool.ts:72,87, ClippingTool.ts:162,170 |
| Mount / unmount | React `usePotree` effect cleanup (usePotree.ts:94-140) | `viewer.destroy()`; StrictMode-safe | one canvas/observer per mount | OK | usePotree.ts:88-140 |

Derived navigation math (verified by script): View direction is `(0,1,0)` rotated by pitch about X then yaw about Z (`View.ts:37-44`); the viewer camera uses rotation order `ZXY` with `rotation.x = PI/2 + pitch`, `rotation.z = yaw` and `up=(0,0,1)` (`viewer.ts:2251-2263`). All presets match:

```
top    yaw 0       pitch -PI/2 -> dir (0,0,-1)
bottom yaw -PI     pitch +PI/2 -> dir (0,0,1)
front  yaw 0       pitch 0     -> dir (0,1,0)
back   yaw PI      pitch 0     -> dir (0,-1,0)
left   yaw -PI/2   pitch 0     -> dir (1,0,0)
right  yaw +PI/2   pitch 0     -> dir (-1,0,0)
```

Orthographic projection: `left/right = +/-radius`, `top/bottom = +/-radius/aspect` (`viewer.ts:2533-2536`); ratio equals the canvas aspect (script: width=20, height=10, ratio=2 for aspect=2). Note this fixes the horizontal world extent to `2*radius`, so vertical world extent (and therefore vertical FOV) changes with aspect; fitting uses the perspective-fov distance from `cameraP` even in ortho (`viewer.ts:979-989`).

## 2. Defects

Status legend: **OPEN** = defect remains in the current working tree; **FIXED** = another worker's uncommitted edit in the working tree resolves it during this audit; **PARTIAL** = NaN/crash removed but the result is still not correct. Fixed items are kept because this report is also the evidence trail for the HEAD `914f74b2` behaviour.

### D1 (PARTIAL, Medium) Orthographic `fov` is no longer NaN, but `vRadius` still uses a fake perspective factor

- Files now: `src/core/rendering/PotreeRenderer.ts:1352` (`camera instanceof THREE.OrthographicCamera ? Math.PI/3 : ...`), `src/core/materials/shaders/pointcloud.vert:680,713` (`slope = tan(fov/2)`, `vRadius = pointSize / projFactor`), `pointcloud.vert:951-957` (`hq_depth_pass` uses `vRadius`), `pointcloud.frag:70-86` (paraboloid uses `vRadius`), `src/viewer/viewer.ts:2533-2538`.
- Original defect (still reproduced against HEAD): `shader.setUniform1f("fov", Math.PI * camera.fov / 180)` with `cameraO.fov === undefined` produced `NaN`; script printed `ortho fov=undefined uniformFov=NaN`, `projFactor=NaN`, `vRadius=NaN`. That NaN propagates into `hq_depth_pass` (`adjustedDepth = w + 2*vRadius`) and paraboloid `gl_FragDepth`; invisibility is [INFERENCE] from GL NaN rasterization. The working-tree fix (fov = PI/3) removes the NaN.
- Remaining issue: in ortho the shader still computes `projFactor` from a 60-degree vertical FOV and the point's view depth, then `vRadius = pointSize/projFactor`. For ortho, the world radius of a point is `pointSize * uOrthoHeight / uScreenHeight` (constant), independent of depth and aspect. The current value is depth-dependent and only coincidentally close at one depth/aspect, so HQ splat depth bias and paraboloid offsets are wrong in orthographic mode.
- Minimal fix: `vRadius = uUseOrthographicCamera ? pointSize * uOrthoHeight / uScreenHeight : pointSize / projFactor;` and skip the perspective `slope/projFactor` computation for ortho.

### D2 (PARTIAL, Low) POC 1.x names are now normalised, but `NORMAL_FLOATS` still decodes incorrectly

- Fixed in working tree: `src/core/loader/POCLoader.ts:19-22` now maps `RETURN_NUMBER`->`return number`, `NUMBER_OF_RETURNS`->`number of returns`, `SOURCE_ID`->`source id`, `NORMAL_FLOATS`->`normal`. Re-run script now prints `POSITION_CARTESIAN,rgba,intensity,classification,gps-time,return number,number of returns,source id,normal`, so the return-number display, return filters, source-id and precedence behave like modern lowercase datasets.
- Original defect (HEAD): only `COLOR_PACKED`/`RGBA`/`INTENSITY`/`CLASSIFICATION`/`GPS_TIME` were renamed; `RETURN_NUMBER`, `NUMBER_OF_RETURNS` and `SOURCE_ID` stayed uppercase. `attributeLocations` has no uppercase keys (`PotreeRenderer.ts:74-92`), and the filter defines check lowercase geometry names (`PotreeRenderer.ts:1233-1256`), so legacy returns rendered as a constant colour and the return filters had no defines. Script output before the fix: `...gps-time,RETURN_NUMBER,NUMBER_OF_RETURNS,SOURCE_ID,NORMAL_FLOATS`.
- Remaining: the worker resolves normals by the original attribute name (`src/workers/potree/decodeBinaryPoints.ts:161-234` branches on `NORMAL_SPHEREMAPPED`/`NORMAL_OCT16`/`NORMAL`). Because `NORMAL_FLOATS` is renamed to `normal` before decoding, it falls through to the generic scalar branch, yielding a 1-component `normal` geometry attribute; `BinaryLoader.ts:114` only handles `NORMAL*`, so the result is uploaded by the generic branch as itemSize 1. `supportsDisplayAttribute('normal')` also does not accept lowercase `normal` (`FloatingToolbar.tsx:193-211`), so the Normals button is disabled for such clouds.
- Minimal fix: keep the raw legacy name for decode selection and normalise only the emitted geometry name (or teach the decoder/`attributeLocations`/`supportsDisplayAttribute` about `normal`), and handle `NORMAL_FLOATS` as a 3-float attribute.

### D3 (FIXED, Medium) Perspective/orthographic toolbar highlight never updated after clicking

- Files: `src/react/FloatingToolbar.tsx:373-387` (items), `601-606` (memo), 316-390 (`buildDefaultGroups` reads `scene.cameraMode`); `src/viewer/viewer.ts:1169-1177` (`setCameraMode` updates scene/store only).
- Repro: click "Orthographic". `setCameraMode` dispatches no viewer event; the store selector in FloatingToolbar only watches `activePanel|profileOpen` (`FloatingToolbar.tsx:616`), so no re-render; even when `runItem` does re-render, `useMemo` deps `[customGroups, viewer, version]` do not change.
- Expected: the orthographic button becomes active and perspective inactive immediately.
- Actual: old highlight stays until an unrelated view event bumps `version`.
- Fix in working tree: `viewer.ts:1177` dispatches `camera_changed`, which is in `VIEWER_EVENTS`; the memo rebuilds and the highlight follows. No further action.

### D4 (Medium) Leaving Cesium controls via `setControls()` leaves the canvas pointer-inert and Cesium input live; view presets/fit are no-ops in Cesium mode

- Files: `src/viewer/viewer.ts:510-525` (`setControls`), `1409-1418` (`setCesiumViewer` sets `domElement.style.pointerEvents='none'`, `inputHandler.setCesiumMode`); `src/core/navigation/CesiumControls.ts:365-376` (`setToolActive`), `388-409` (`destroy` restores pointer events/SSC); `CesiumControls.update` overwrites `scene.view` every frame.
- Repro: `viewer.setCesiumViewer(...)`, then click toolbar Orbit/Earth/Flight/Helicopter (they call `setControls`). `setControls` disables/removes the Cesium listener but never calls `cesiumControls.destroy()`; canvas keeps `pointerEvents:'none'` and Cesium SSC stays enabled. Separately, click Top view or Fit while Cesium is attached: `CesiumControls.update` rewrites view position/yaw/pitch before render.
- Expected: switching controls restores Potree input (pointer events, SSC off); presets/fit either act or are disabled.
- Actual: Potree controls receive no pointer events; Cesium still consumes them; preset/fit changes are overwritten each frame.
- Minimal fix: in `setControls`, when switching away from `this.cesiumControls`, destroy/restore it (or expose `detachCesiumViewer()`); disable/route view/fit commands to Cesium `flyTo` while Cesium controls are active.

### D5 (FIXED, Medium) Project/GeoPackage drag-and-drop threw `ReferenceError: viewer is not defined`

- File: `src/viewer/viewer.ts:1690-1766`; the drop handler references `viewer` at lines 1719, 1726, 1746 inside a class method where no `viewer` binding exists (`grep` shows only an unrelated local at 1856).
- Repro: drop a `.json5` Potree project or `.gpkg` onto the page.
- Expected: `loadProject`/`GeoPackageLoader` runs.
- Actual: ReferenceError inside the async handler; nothing loads (unhandled rejection).
- Fix in working tree: the handler now uses `this` (`viewer.ts:1199,1720,1727,1747`) inside the arrow function; JSON5 and GPKG drops resolve to the viewer.

### D6 (FIXED, Medium) Selecting a custom (extra) attribute crashed the renderer: `material.getRange` was not implemented

- Files: `src/core/rendering/PotreeRenderer.ts:1070-1113` (extra branch calls `material.getRange(attName)`), `src/core/materials/PointCloudMaterial.ts:61-65` (`ranges` Map; `getRange` added by the working-tree fix).
- Repro (public API, before the working-tree fix): load a cloud with a custom geometry attribute, set `pointcloud.material.activeAttributeName = '<custom>'`, render. `typeof material.getRange === 'undefined'` (script).
- Expected: extra attribute shaded through `aExtra` with its range.
- Actual: `TypeError: material.getRange is not a function` inside `renderNodes`, aborting the frame.
- Fix in working tree: `PointCloudMaterial.ts:63-65` adds `getRange(name)` returning `ranges.get(name) ?? null`; the renderer then falls back to `attExtra.range`, so the frame no longer throws. Script now prints `typeof getRange = function`.

### D7 (PARTIAL, Medium) No-colour fallback is fixed, but `rgba` and property-panel modes are still not gated

- Files: `src/core/octree/PointCloudOctree.ts:160-180` (fallback `selected='rgba'` even when no colour attribute exists; zero/invalid range check only rejects exact 0); `src/react/FloatingToolbar.tsx:390-391` (rgba/elevation never disabled); `src/react/PointCloudPropertyPanel.tsx:13-21,241-260` (all modes always offered; no `disabled`).
- Fixed in working tree: `PointCloudOctree.ts:161` now defaults `selected = 'elevation'`; script shows `cloud elevation -> active=elevation`. A position-only cloud therefore starts with the procedural elevation ramp instead of black.
- Remaining: the toolbar `rgba` item is still never disabled (`FloatingToolbar.tsx:396`) even when no colour attribute exists, and the property-panel select still offers every mode unconditionally (`PointCloudPropertyPanel.tsx:13-21,241-260`): selecting `intensity`/`normal`/`gps-time` on a cloud lacking the attribute gives unbound-attribute black/constant output.
- Expected: unavailable modes are disabled or rejected.
- Minimal fix: disable `rgba` when neither `rgba`/`rgb`/`COLOR_PACKED` exists, and add `disabled` option state to the property-panel select (or guard in `handleAttributeChange`).

### D8 (FIXED, Medium) `controls.enabled` / `inputHandler.enabled` were not enforced for drag, wheel or touch handlers

- Files: `src/core/navigation/InputHandler.ts:96-103` (`getSortedListeners` does not filter), `559` (only `onMouseWheel` checks `this.enabled`), `821,827` (only long-press checks); `src/core/navigation/OrbitControls.ts:19,80` (only `touchMove` checks `enabled`); `EarthControls.ts` / `FirstPersonControls.ts` contain no `enabled` reference at all; callers `ScreenBoxSelectTool.ts:82-83`, `ClippingTool.ts:165,173`.
- Repro: start screen-box clip (`controls.enabled=false`), then scroll: `onMouseWheel` checks the handler flag (still true) and dispatches to all listeners; `OrbitControls`'s wheel handler has no enabled check -> camera zooms during the clip selection. Start polygon clip (`inputHandler.enabled=false`), then mousedown/mousemove/touch: most InputHandler handlers still run (only wheel and long-press are gated).
- Expected: disabled controls/tools do not navigate.
- Actual: wheel zoom (and touch/other handler paths) still active; the flags give false safety.
- Fix in working tree: `InputHandler.ts:99` filters listeners with `enabled !== false`; `onTouchStart/End/Move`, `onDoubleClick`, `onMouseDown/Up` return early when `this.enabled` is false; setting `enabled=false` also clears `drag`/`hoveredElements` (`InputHandler.ts:82-86`). Clipping tool now uses `controls.enabled` (`ClippingTool.ts:110-111,164,172`). `ScreenBoxSelectTool`/`ClippingTool` therefore stop navigation as intended.

### D9 (FIXED, Medium) Wheel zoom could drive `view.radius` negative then diverge

- File: `src/core/navigation/OrbitControls.ts:59,98,258-264`; no lower clamp before `view.radius = radius`.
- Repro (script): `view.radius=10`; dispatch 5 wheel notches in one frame (`delta=120` each), then `update(1/60)` five times -> `radius = -1398425.06`; 100 more iterations -> `-6.98e109`. Trackpads commonly deliver several wheel events per frame.
- Expected: radius clamped to a small positive epsilon (and the view stays outside the pivot).
- Actual: camera crosses the pivot, flips direction and the radius feedback diverges.
- Fix in working tree: `OrbitControls.ts:260` clamps to `Math.max(1e-6, ...)`. Re-running the reproduction now prints `radius after strong zoom 0.000001` and `radius after 100 more 0.000001` instead of `-1.4e6` / `-6.9e109`. Earth/FirstPerson still need the same review if they can reach zero, but the proven divergence is fixed.

### D10 (Medium, performance) Renderer is resized every frame, resetting the WebGL drawing buffer

- File: `src/viewer/viewer.ts:2528-2531` inside `renderDefault`, called every frame; `three` `WebGLRenderer.setSize` assigns `canvas.width`/`canvas.height` unconditionally (`node_modules/three/src/renderers/WebGLRenderer.js:671-699`), which reallocates/clears the drawing buffer each frame (same-value assignment included per HTML spec). A second resize path exists at `viewer.ts:1833-1844` (ResizeObserver).
- Repro: observe frame cost / canvas resets; static code is conclusive.
- Expected: resize only on container or `scaleFactor` change.
- Actual: full canvas reallocation every frame even when dimensions are unchanged.
- Minimal fix: compare `renderer.getSize(...)` with the computed width/height (and `scaleFactor`) before calling `setSize`, or drive size exclusively from the ResizeObserver.

### D11 (Low) HQ renderer ignores point shape and opacity

- Files: `src/core/rendering/HQSplatRenderer.ts:180` and `227` (`shape = PointShape.CIRCLE` every pass), `205-262` (no `opacity` copy); `pointcloud.frag:101-108` (`weighted_splats` overwrites alpha with the splat weight).
- Repro: enable HQ; switch shape Square/Paraboloid or move the opacity slider in the property panel.
- Expected: selected shape/opacity affects output, or the controls are disabled in HQ.
- Actual: no visual change (`PARABOLOID` is advertised as "Mịn (HQ)" while HQ forces circles; opacity is overwritten by the weight).
- Minimal fix: copy a supported shape/opacity into the HQ attribute/depth materials (or hide/disable those controls when `useHQ` is true).

### D12 (PARTIAL, Low) Escape now cancels insertions, but the insertion highlight still sticks after completion

- Fixed in working tree: `FloatingToolbar.tsx:573-580` now calls `cancelInsertions(viewer)` after clearing the panel state.
- Remaining: `runItem` still sets `activeTool` for insertion tools (`FloatingToolbar.tsx:664-668`) and nothing subscribes to `insertion_ended`/pending completion to clear it. Repro: start Distance measurement, finish with right-click (or let maxMarkers complete it); the button stays `aria-pressed="true"` until another toolbar item or Escape. Files: `FloatingToolbar.tsx:664-668`, no `insertion_ended` listener.
- Minimal fix: `setActiveTool(null)` when `trackPendingInsertion` completes/cancels (both onEnd paths).

### D13 (Low) Material blend state is stale when `useEDL` changes while opacity < 1

- File: `src/core/materials/PointCloudMaterial.ts:247-262` (`updateShaderSource` has no branch for `opacity < 1 && useEDL`).
- Repro (script): `opacity=0.5` -> additive/transparent/depthTest=false; `useEDL=true` -> state unchanged (still additive/transparent/depthTest=false); `useEDL=false` -> unchanged. Only setting opacity back to 1 resets it.
- Expected: consistent material state for the current combination.
- Actual: `material.transparent/blending/depthTest` remain in the opacity branch when EDL is enabled. The custom `Renderer` overrides GL state per pass, so this is latent for three-rendered consumers, not observed in the pRenderer path.
- Minimal fix: handle the `opacity < 1 && useEDL` case explicitly (or centralise blend state in one function).

### D14 (Low) LAS/LAZ path advertises `gps-time` but never produces it; `setMaterial('gps time')` aliases don't match the hyphenated name

- Files: `src/core/loader/LasLazLoader.ts:611-617` (declares `gps-time`), `458-465` (geometry omits gps-time); `src/viewer/viewer.ts:710-726` (`'gps time': ['gps time','gpsTime']`, while geometry/pointAttributes use `gps-time`).
- Repro: load a LAS/LAZ cloud, select GPS time in the property panel (or call `viewer.setMaterial('gps time')`): the property panel declares `gps-time` from `pointAttributes`, but geometry has no attribute and the alias never matches. Output is a constant gradient (unbound `gpsTime=0`); `getGpsTimeExtent` returns `[Infinity,-Infinity]` (viewer.ts:1065-1080).
- Expected: GPS time displayed for formats that carry it; otherwise gated/disabled.
- Actual: constant colour / unusable API selection.
- Minimal fix: decode and upload gps-time for LAS formats 1/3/4/5 (and add it to the geometry), or remove the declaration; change the alias to `'gps-time'` and gate on geometry presence.

### D15 (Low) EPT/COPC declares a fixed attribute set, drops normals/schema columns, and makes `supportsDisplayAttribute` trust declarations

- Files: `src/core/octree/PointCloudEptGeometry.ts:101-112` (fixed attribute list, no normals; adds never-produced `returnNumber` camelCase); EPT decoders have no normal output (`src/workers/ept/decodeEpt.ts`, `decodeEptLaz.ts`); `src/core/loader/ept/BinaryLoader.ts:74-100` sets `intensity`/`classification`/return attributes only when the worker returned data, while the point-attribute table always declares them.
- Repro: EPT/COPC source with `NormalX/NormalY/NormalZ` or extra dimensions; the Normals button is permanently disabled and extra dimensions cannot be selected. An EPT-binary source without intensity/returns still passes `supportsDisplayAttribute` (it checks point attributes, not geometry) and selects a mode whose GL attributes are unbound.
- Expected: attributes match the dataset schema; unsupported modes are disabled.
- Actual: normals/extra data dropped; false-positive toolbar enablement gives constant/black output for missing columns. The declared `returnNumber` camelCase attribute also makes `supportsDisplayAttribute` return true for a name that is never bound (harmless today because lowercase `return number` is also declared).
- Minimal fix: build EPT/COPC point attributes from `ept.schema`/COPC dimensions, emit matching geometry attributes, and make `supportsDisplayAttribute` check a loaded node's geometry (or loaded-attribute set) instead of only the declared table.

### D16 (Low) Classification LUT culls a cloud without a classification attribute when class 0 is hidden

- Files: `src/core/materials/shaders/pointcloud.vert:779-785` (unconditional `getClassification()` alpha cull); `src/core/materials/PointCloudMaterial.ts:520-569`; panel always lists ASPRS classes.
- Repro: cloud with no `classification` attribute; hide "never classified" (0). Unbound `classification` is 0, LUT alpha 0 -> every point gets `gl_Position=(100,100,100,0)`.
- Expected: the class filter is a no-op (or disabled) when the attribute is absent.
- Actual: whole cloud disappears.
- Minimal fix: emit the classification cull define only when the attribute exists (and bypass LUT sampling otherwise), or disable the classification panel for such clouds.

### D17 (FIXED, Low) Settings HQ toggle bypassed `setQuality`, so disabling HQ kept the HQ renderer and emitted no event

- Files: `src/react/panels/SettingsPanel.tsx:202-211` assigns `viewer.useHQ = value`; `src/viewer/viewer.ts:747-755` (`setQuality`) contains the dispose/`quality_changed` logic.
- Repro: enable then disable "Splat quality (HQ)" in Settings. `HQSplatRenderer` (render targets, per-cloud materials) stays allocated until another path disposes it; no `quality_changed` event is emitted.
- Expected: `setQuality` semantics (dispose + event) on every switch.
- Actual: resources retained; listeners not notified.
- Fix in working tree: `SettingsPanel.tsx:208` now calls `viewer.setQuality?.(value ? 'splats' : 'standard')`, which disposes the HQ renderer and dispatches `quality_changed`. Optional residual: `SETTINGS_EVENTS` does not include `quality_changed`, so the checkbox would not follow external quality changes; low.
- Verification note: `tests/react/settings-hq.test.tsx` now fails because its mock viewer has no `setQuality`; the test must be updated to mock `setQuality` (or the panel should fall back to `viewer.useHQ = value` when `setQuality` is absent). This failure is present at the end of the audit.

### D18 (Low) Earth fly-to tween is not cancelled by user input

- File: `src/core/navigation/EarthControls.ts:157-207` creates/starts a TWEEN and pushes it; `update()` (216-267) never stops tweens (Orbit does via `stopTweens` at 44-61; FirstPerson stops at 169-177).
- Repro: double-click to fly in Earth mode, then drag/scroll during the 600 ms animation: tween keeps writing position while earth zoom also writes `view.position`.
- Expected: first user input cancels the fly animation.
- Actual: competing writes; camera may snap at tween end.
- Minimal fix: stop/clear `this.tweens` on drag and wheel in EarthControls (mirror OrbitControls).

### D19 (Low) Fit to screen on an empty scene moves the camera to ~2 units from the origin

- Files: `src/viewer/viewer.ts:1082-1088`; `src/core/utils/CameraExtensions.ts:15-47`; `Scene.getBoundingBox([])` returns an empty Box3 (`Scene.ts:147-164`).
- Repro (script): empty Box3 -> `getBoundingSphere` returns center (0,0,0), radius `-1`; `zoomToPerspective` uses `|radius|/sin(fov/2) = 2`, so the camera is placed 2 units from origin rather than left unchanged. If the cloud set is empty, clicking Fit still animates/moves the view.
- Expected: no-op when there are no point clouds.
- Actual: view jumps to the origin vicinity (and ortho radius becomes -1).
- Minimal fix: early-return in `fitToScreen`/`viewer.zoomTo` when `node.boundingBox.isEmpty()` or radius <= 0.

### D20 (Low, performance) Classification LUT is recomputed every frame for every visible cloud

- File: `src/viewer/viewer.ts:2074-2077` calls `material.recomputeClassification()` unconditionally in `update()`; `PointCloudMaterial.ts:520-569` loops 256 entries and writes/compares per frame (texture upload only on change).
- Expected: recompute only when visibility/colour data changes.
- Actual: 256 comparisons x clouds x frames plus dispatch churn.
- Minimal fix: cache a classification revision in the viewer and call `recomputeClassification` only after `setClassifications`/`setClassificationVisibility`.

### D21 (Low) ClassificationFilterPanel keeps a listener on the old scene after `viewer.setScene`

- File: `src/react/ClassificationFilterPanel.tsx:67-87`: the effect adds `viewer.scene?.addEventListener('pointcloud_added', sync)` and its cleanup removes it from `viewer.scene` at unmount time, but the effect deps are `[viewer]`. After a scene swap the cleanup can only remove from the new scene, leaving a listener attached to the old one, and the new scene's `pointcloud_added` never refreshes the panel. There is also no `pointcloud_removed` listener, so removing the last cloud leaves stale classes/ranges.
- Repro: mount the panel, call `viewer.setScene(other)`, add a point cloud: panel state stays stale; the old scene retains the sync listener.
- Expected: panel follows the active scene and refreshes on add/remove.
- Actual: stale listener + stale UI.
- Minimal fix: subscribe to `viewer`'s `scene_changed` and re-attach, and listen for both `pointcloud_added` and `pointcloud_removed`.

## 3. Commands and outputs

```
$ npx tsc --noEmit
TSC_EXIT=0

$ npx vitest run
Test Files  1 failed | 46 passed (47)
     Tests  273 passed | 1 failed (274)
```

Throwaway scripts (not committed; `/tmp/audit`):

1. `modes.ts` (jsdom + vite-node): material defines and state.
```
attr rgba -> #define color_type_rgba
attr elevation -> #define color_type_elevation
attr intensity -> #define color_type_intensity
attr classification -> #define color_type_classification
attr return_number -> #define color_type_return_number
attr normal -> #define color_type_normal
attr gps-time -> #define color_type_gps_time
attr number_of_returns -> #define color_type_number_of_returns
attr source_id -> #define color_type_source_id
attr level of detail -> #define color_type_level_of_detail
pointSizeType 0/1/2 -> fixed/attenuated/adaptive_point_size
shape 0/1/2 -> square/circle/paraboloid_point_shape
edl -> true
size uniforms size=3.5 min=1 max=9
opacity1 0/false/true/true/3
opacity0.5 2/true/false/true/1
opacity0.5+edl 2/true/false/true/1
opacity0.5-edl 2/true/false/true/1
opacity1 again 0/false/true/true/3
class5 alpha=0 class6 alpha=255
cloud rgba,intensity -> active=rgba
cloud INTENSITY,CLASSIFICATION,RETURN_NUMBER -> active=rgba attr(return_number)=false attr(RETURN_NUMBER)=true
cloud elevation -> active=rgba
view top..right match=true (all six)
ortho fov=undefined uniformFov=NaN
ortho slope=NaN projFactor=NaN vRadius=NaN isNaN=true
ortho frustum width=20 height=10 ratio=2 aspect=2
```

2. `poc.ts`: real `POCLoader.load` against a synthetic 1.7 `cloud.js`.
```
names: POSITION_CARTESIAN,rgba,intensity,classification,gps-time,RETURN_NUMBER,NUMBER_OF_RETURNS,SOURCE_ID,NORMAL_FLOATS
```

3. `poc2.ts`: unrecognised names are silently dropped.
```
names: POSITION_CARTESIAN          # input also had RGB, NormalX/Y/Z, RETURNS
```

4. `extra.ts`:
```
typeof getRange = undefined ; ranges is Map
```

5. `orbit.ts`: wheel over-zoom.
```
radius after strong zoom -1398425.0617283948
radius after 100 more -6.975198679242307e+109
```

6. `empty-fit.ts`:
```
box empty? true min [ Infinity, Infinity, Infinity ] max [ -Infinity, -Infinity, -Infinity ]
sphere center [ 0, 0, 0 ] radius -1
```

7. `node --input-type=module -e ...`:
```
false undefined true      # 'fov' in OrthographicCamera, camera.fov, isOrthographicCamera
```

Post-fix re-checks against the working tree (same scripts, after the other workers' edits):

```
$ npx vite-node /tmp/audit/poc.ts
names: POSITION_CARTESIAN,rgba,intensity,classification,gps-time,return number,number of returns,source id,normal

$ npx vite-node /tmp/audit/extra.ts
typeof getRange = function ; ranges is Map

$ npx vite-node /tmp/audit/orbit.ts
radius after strong zoom 0.000001
radius after 100 more 0.000001

$ npx vite-node /tmp/audit/modes.ts | grep cloud
cloud rgba,intensity -> active=rgba ...
cloud INTENSITY,CLASSIFICATION,RETURN_NUMBER -> active=elevation ...
cloud elevation -> active=elevation ...

$ npx vite-node /tmp/audit/empty-fit.ts
box empty? true min [ Infinity, Infinity, Infinity ] max [ -Infinity, -Infinity, -Infinity ]
sphere center [ 0, 0, 0 ] radius -1

$ grep -n 'camera instanceof THREE.OrthographicCamera' src/core/rendering/PotreeRenderer.ts
1352: shader.setUniform1f("fov", camera instanceof THREE.OrthographicCamera ? Math.PI / 3 : ...)
```

`npx tsc --noEmit` exit 0 and `npx vitest run` = 47 files, 273 passed / 1 failed were re-run after these edits were present in the working tree. The failure is `tests/react/settings-hq.test.tsx`, caused by the in-flight D17 fix (`SettingsPanel` now calls `viewer.setQuality`, while the test mock only exposes `useHQ`); it needs a mock/test update by the owner of that fix. The ortho `vRadius` residual (D1) is a code/maths finding, not a browser-verified visual result.

## 4. Browser-only gaps

- No GL context was created: actual pixel output for every colour mode, EDL, HQ, EDL shadows, and classification culling is inferred from shader defines/uniforms/LUT data, not observed. D1's "points disappear" is an inference from NaN clip/depth values.
- No real pointer/touch events were driven: D8 (wheel during box select), D12 (stuck toolbar state), D3 (stale highlight), D4 (Cesium handoff) are code-path findings; D9's runaway radius was reproduced through the controller's own event/update API, not a browser trackpad.
- Resize cost (D10) was not profiled; conclusion rests on `three`'s unconditional `canvas.width` assignment.
- HQ shape/opacity (D11) was not visually compared frame-by-frame; it is proven by the HQ renderer overwriting shape and by the weighted-splat fragment overriding alpha.
- No Vite build, no browser inspection, no network datasets beyond the repository fixtures.

## 5. Negative findings (checked, no defect found)

- `setControls`: disables old controls, removes exactly one listener, enables the new one; no duplicate listener registration. Repeated `setControls(same)` is a no-op (`viewer.ts:510-525`).
- Scene listeners: viewer attaches one `pointcloud_added`/`pointcloud_removed`/`volume_removed` bundle per scene and detaches the old bundle on `scene_changed` (`viewer.ts:368-392`); measuring/volume/profile/annotation tools rebind scene listeners in their own `scene_changed` handlers.
- Tool cancel: every insertion tool registers a `cancel_insertions` handler that removes its DOM/SVG/object state (`AnnotationTool.ts:87`, `ClippingTool.ts:151-174`, `MeasuringTool.ts:240-281`, `VolumeTool.ts:132-137`, `ProfileTool.ts:123-128`); `Viewer.destroy` dispatches it before clearing `inputHandler.drag`, so destroy-while-dragging does not leave a live insertion.
- Project view presets match the actual camera rotation model exactly (script: six of six `match=true`), and compare checked as `false` in tests, so projection/orientation math is consistent.
- Mount/unmount with React StrictMode: `usePotree` cleanup destroys the first viewer and re-creates one canvas/observer; no duplicate canvas was observed in the lifecycle tests (`tests/react/viewer-lifecycle.test.ts`, passing).
- Attribute defines for modern lowercase names all resolve: `rgba`, `elevation`, `intensity`, `classification`, `return_number`, `normal`, `gps-time` (sanitized `gps_time`), `number_of_returns`, `source_id`, `level of detail` (script).
