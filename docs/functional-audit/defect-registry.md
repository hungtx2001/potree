# Defect registry

Every entry was reproduced or derived from a concrete source path. Fixed entries
have a regression test or a browser assertion listed.

## Fixed — reproducible crashes

| ID | Severity | Defect | Root cause | Fix | Test |
|---|---|---|---|---|---|
| C1 | High | Dropping a project `.json5`/`.gpkg` throws `ReferenceError: viewer is not defined` | `Viewer.initDragAndDrop` handler referenced an undeclared `viewer` | Use `this` inside the arrow handler | `functional.spec.ts` project-drop test |
| C2 | High | Screen clip click with no drag uploads a singular clip matrix; clipping becomes all/none | `ScreenBoxSelectTool` accepted `scale.x/y=0`; viewer tested determinant before `updateMatrixWorld` | Reject zero-area selection, cancel/remove the volume, update matrices before determinant filter | `functional.spec.ts` zero-area test |
| C3 | High | Polygon clip vertices after the first stay at NDC 0 | capture-phase `mouseup` started a marker drag before `InputHandler` bubble `mouseup` nulled the drag | Defer drag with `queueMicrotask`, stop after vertex-limit cancel, disable controls | `functional.spec.ts` polygon test |
| C4 | Medium | Custom attribute shading crashes with `material.getRange is not a function` | renderer called a method absent from `PointCloudMaterial` | Added `getRange()` | `tests/core/measure.test.ts` + source |
| C5 | High | Orthographic camera produces `NaN` fov/projFactor/vRadius, breaking HQ/paraboloid depth | orthographic camera has no `.fov`; renderer uploaded `NaN` | upload a finite 60° equivalent for ortho | `functional.spec.ts` POV/ortho test |
| C6 | Medium | Vanilla “Volume Clip Box” throws `args.type is not a constructor` and never sets `clip` | `VolumeTool.startInsertion` expects a constructor, toolbar passed a string | pass `{clip:true,name:'Clip Volume'}` | vanilla unit + source |

## Fixed — logic and geometry

| ID | Defect | Fix | Test |
|---|---|---|---|
| L1 | Georeferenced clip culling applied `clipBox.inverse` to cloud-space AABBs | Apply `pointcloud.matrixWorld` before the clip inverse | Browser translated-cloud test |
| L2 | Screen depth range used local `boundingBox` against a world camera | Use `getBoundingBoxWorld()` with a transformed fallback | Browser translated-cloud test |
| L3 | Clip changes did not invalidate visibility cache (task/method/move/remove) | Assemble clip materials before visibility; compare a clip signature and `markVisibilityDirty()` | Browser inside/outside/remove tests |
| L4 | CPU culling ignored polygon clips under `SHOW_INSIDE` | Skip node culling when clip polygons exist; GPU still filters per point | Polygon browser test |
| L5 | Constrained measurements completed one click early and kept dragging after completion | Complete only when `points.length > maxMarkers`; remove preview for any `maxMarkers > 1`; only start drag if not ended | Real-click measurement browser test |
| L6 | Cancelled measurements were left in the scene (vanilla/direct API) | Remove incomplete measurement in `MeasuringTool.cancel` | Unit lifecycle + browser |
| L7 | Circle with collinear/duplicate points produced NaN center and “0.000” | Reject degenerate circumcircle and hide circle geometry | `measure.test.ts` |
| L8 | Zero-length azimuth returned 90° | Return NaN for zero direction and hide the azimuth node | `measure.test.ts` |
| L9 | `showDistances` default became `undefined` | Use `args.showDistances ?? true` | Browser measurement options |
| L10 | Orbit wheel zoom could drive radius negative and diverge | Clamp radius to `1e-6` | Source + wheel test (input blocked during screen clip) |
| L11 | `controls.enabled`/`inputHandler.enabled` was not enforced for drag/wheel/touch | Filter disabled input listeners and early-return mouse/touch handlers when disabled | Wheel-during-screen-clip browser test |
| L12 | Cameras mode buttons did not update their active highlight | Dispatch `camera_changed` from `setCameraMode` | POV/ortho browser test checks `aria-pressed` |
| L21 | Orthographic `vRadius` still used a fake perspective factor after the NaN fix | Use `pointSize * uOrthoHeight / uScreenHeight` for ortho splat radius | Ortho HQ pixel test |
| L22 | Profile Fit View passed plain objects to `Box3.getSize/getCenter`, crashing on a populated profile | Use `THREE.Vector3` targets | Browser Fit View click after `numPoints > 0` |
| L23 | Profile pointer/wheel listeners stayed on the old render area after React reparenting | Bind to `renderer.domElement` | Browser wheel changes profile scale |
| L24 | Legacy `NORMAL_FLOATS` mapped to lowercase `normal`, decoded as one scalar | Map to `NORMAL`; decoder emits three floats | Decode unit test reads XYZ |
| L13 | Orthographic fov NaN and POV had no camera fields | finite ortho fov; POV captures camera position/target before insertion | Ortho + POV browser tests |
| L14 | Annotation deletion emitted no `annotation_removed`; Layers stayed on old scene | Dispatch removal; subscribe Layers to `scene_changed` | Functional annotation/tree test |
| L15 | React profile canvas stayed 300×200 because ProfileWindow still sized its old container | Point `ProfileWindow.renderArea` at the React canvas container and restore on unmount | Profile panel size test |
| L16 | Profile overlay did not sync on scene change; controller ignored cloud removal | Rebuild overlay profiles; listen for `pointcloud_removed` and recompute | Source + scene-swap test |
| L17 | Legacy uppercase POC attributes were not bound to shader/filter names | Normalize `RETURN_NUMBER`, `NUMBER_OF_RETURNS`, `SOURCE_ID`, `NORMAL_FLOATS`; BinaryLoader accepts `normal` | POC parser unit test |
| L18 | Renderer set canvas size every frame, resetting drawing buffer | Compare current renderer size before `setSize` | Source + all browser tests |
| L19 | Properties panel offered attributes the cloud lacks | Disable unsupported select options; fallback initial attribute to elevation | Source + attribute unit |
| L20 | Cesium controls were not destroyed when switching to Potree controls | `setControls` destroys `cesiumControls` and restores pointer/SSC state | Source only; BLOCKED E2E |

## Closed in the completion work order

| ID | Defect | Fix | Evidence |
|---|---|---|---|
| O1 | Clip save/load lost polygon clips, task/method, stable type and Euler order | Save/load box, screen, polygon and sphere volumes; stable type strings; `clipTask`/`clipMethod`; `rotation.fromArray` | `save-project.test.ts`, `project-roundtrip.spec.ts` |
| O2 | HQ forced circle/opacity | Capability API; unsupported shape/opacity disabled or marked | `pointcloud-property-panel-hq.test.tsx`, `rendering-attrs.spec.ts` |
| O3 | LAS/LAZ declared but did not upload GPS time | Decode, upload, normalize/range/filter; only declare attributes present in the record format | `attributes.test.ts`, `loaders.test.ts`, `rendering-attrs.spec.ts` |
| O4 | EPT/COPC dropped normals/extras | Schema/header attribute tables + shared upload; normal capability share | `loaders.test.ts`, `pointcloud-property-panel-normals.test.tsx`; R13 caveat remains |
| O5 | Classification cull when attribute absent | `#define has_classification` guard | `rendering-attrs.spec.ts`, `classification.test.ts` |
| O6 | `setShowAnnotations(false)` was dead | Gate `updateAnnotations`; DOM/sprite/hit-test switching | `annotation-visibility.test.ts`, `profile-annotation.spec.ts` |
| O7 | Direct `ProfileTool` cancel left incomplete profile | Tool-owned cleanup; teardown disposal | `profile-tool-lifecycle.test.ts`, `profile-controller.test.ts` |
| O8 | Delete key, canvas selection and transform unreachable | Selection registration/ancestor resolution; viewer-scoped Delete; volume-only gizmo | `selection-transform.test.ts`, `selection-transform.spec.ts` |

## Open defects / limits (not marked PASS)

| ID | Severity | Defect | Effect | Next step |
|---|---|---|---|---|
| O9 | Low | Native tooltip pixels cannot be captured headlessly | tooltip content verified by DOM only | headed/OS capture or custom tooltip layer |
| O10 | Low | Vanilla `loadGUI` callback aborts on `VRButton.createButton(...).then` | legacy GUI bootstrap incomplete after toolbar creation | guard the VRButton return or update to current three API |
| O11 | Low | No vendored EPT/COPC point tile with actual normals | decoded EPT normal XYZ unproven; R13 stays PARTIAL | add a small real EPT/COPC fixture with known NormalX/Y/Z and assert decode + shading |
| O12 | Low | Cesium 1.127 runtime is provisioned from `/tmp`, not vendored | fresh checkout skips N09 | pinned test-only Cesium artifact or fixture provisioning |

## Pre-existing / environment notes

- Four oxlint warnings in `src/core/types.ts`, `src/core/Annotation.ts` and
  `src/viewer/viewer.ts` are untouched.
- Software WebGL only; no physical-GPU claim.
- No Cesium runtime is installed in the browser fixture.

## Fixed — production integration work order

| ID | Severity | Defect | Root cause | Fix | Test |
|---|---|---|---|---|---|
| I1 | High | Every `Viewer.destroy()` leaked two permanent `window` device-orientation listeners | `DeviceOrientationControls` registered handlers without retaining them | Store `[type, listener]` pairs and remove them in `dispose()`; `Viewer.destroy()` calls it | `device-orientation-lifecycle.test.ts`; consumer route-mount listener counts |
| I2 | High | Polygon clip vertices were placed by a post-click drag; first two vertices coincided and selection missed | `startInsertion` pre-added a marker and `mouseup` restarted dragging; vertex NDC came only from drag events | Add each vertex at the clicked NDC; finalize on right-click at ≥3 vertices; no synthetic drag | `functional.spec.ts` polygon test, `selection-transform.spec.ts` polygon select/Delete |
| I3 | High | Shipped package returned 404s for icons, workers and CSS-dependent assets under new bases | Resource URLs were derived from development paths | Central `resolveResourceUrl` + runtime resource root; all call sites migrated | `assets.spec.ts` 5 cases (dist, source, subpath, relative, CDN) |
| I4 | Medium | `public API` advertised a dead `onPointCloudLoaded`, untyped results and silent `setLanguage` no-op | Runtime snapshot at import; missing option forwarding; no typing | Forward option, typed events/overloads/result union, abortable `loadPointCloud`, documented warn-once `setLanguage` | `public-api.test.ts`, `tests/consumer-api/public-api.ts` |
| I5 | Medium | Consumer builds depended on `/tmp/cesiumpkg` and silently skipped N09 | Test fixture hardcoded a developer path | `cesium-runtime.mjs` cache provisioning; missing runtime fails the test | `camera-cesium.spec.ts` N09, release readiness report |
