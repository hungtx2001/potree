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

## Open defects (not marked PASS)

| ID | Severity | Defect | Effect | Next step |
|---|---|---|---|---|
| O1 | Medium | `saveProject` omits `clipTask`/`clipMethod` and polygon clip volumes | project reload loses polygon clips/task mode | serialize task/method and polygon camera + markers; restore into `scene.polygonClipVolumes` |
| O2 | Medium | HQ renderer forces CIRCLE and overrides opacity | shape/opacity controls do nothing in HQ | copy supported shape/opacity or disable controls while HQ is on |
| O3 | Medium | LAS/LAZ declares `gps-time` but does not upload it | GPS-time mode shows a constant/black gradient on LAS | decode/upload gps-time or remove declaration and disable UI |
| O4 | Medium | EPT/COPC geometry drops normals and extras | Normals disabled, extra dimensions unavailable | build attributes from EPT/COPC schema |
| O5 | Low | Classification LUT culls a cloud with no classification attribute when class 0 is hidden | whole cloud can disappear | skip classification cull when attribute absent |
| O6 | Low | `viewer.setShowAnnotations(false)` is dead | global annotation visibility does nothing | gate `updateAnnotations` on the flag |
| O7 | Low | Direct `ProfileTool` cancellation can leave an incomplete profile | API consumers see a partial object | remove incomplete profile in `ProfileTool.cancel` |
| O8 | Low | `Delete` key has no listener; canvas object selection/transformation is unreachable | keyboard delete and transform tool cannot be used | register select listeners + delete handler, or mark unsupported in UI |
| O9 | Low | Native tooltip pixels cannot be captured headlessly | tooltip content verified by DOM only | headed/OS capture or custom tooltip layer |
| O10 | Low | Vanilla `loadGUI` callback aborts on `VRButton.createButton(...).then` | legacy GUI bootstrap incomplete after toolbar creation | guard the VRButton return or update to current three API |

## Pre-existing / environment notes

- Four oxlint warnings in `src/core/types.ts`, `src/core/Annotation.ts` and
  `src/viewer/viewer.ts` are untouched.
- Software WebGL only; no physical-GPU claim.
- No Cesium runtime is installed in the browser fixture.
