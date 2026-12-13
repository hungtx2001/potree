# Potree 2 source-level feature parity audit

Date: 2026-12-13
Legacy reference: `origin/feature/webodm-sync` @ `4237c94a` (`potree` 1.8.0 + WebODM sync)
Working tree: `refactor/npm-package` @ `138c6b58` plus local changes (not committed)
Scope: every subsystem listed in the task. Parity was accepted only from behaviour, tests, or
source-level comparison of the actual implementation paths — never from class/method existence.

## Status legend

| Status | Meaning |
| :--- | :--- |
| `VERIFIED_PARITY` | Same observable behaviour, exercised by a test or the browser suite. |
| `IMPROVED` | Behaviour matches or extends the legacy implementation, with a test or browser run. |
| `INTENTIONAL_CHANGE` | Deliberate refactor difference; the legacy behaviour is not required or is unsafe. |
| `REGRESSION` | Legacy behaviour is required but broken or lost. None remain after fixes below. |
| `MISSING` | A legacy/WebODM feature has no current implementation. |
| `NOT_TESTED` | Implementation exists and matches by inspection, but no test exercises the full path. |
| `PENDING_PC_VERIFICATION` | Needs GPU/desktop verification outside the headless environment. |

## Verification commands (run after the last edit)

```sh
npx vitest run       # 37 files, 225 tests passed
npm run typecheck    # passed
npm run lint         # passed; 3 pre-existing warnings (duplicate point-colour enum values, legacy this-alias)
npm run test:browser # build + 3 Playwright tests passed (formats, React UI, scene swap)
```

The browser run loads Potree 2, Potree 1 (LAZ/LAS node attributes), COPC, EPT binary/laz/zstd,
direct LAZ, classification filtering, measurement/profile/volume/clip/annotation insertion and
cancellation, drawer/toolbar behaviour, and viewer disposal. Software WebGL (ANGLE/SwiftShader)
was used; no physical GPU.

## Matrix

### Core engine, viewer and project

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Viewer construction and render loop | `src/viewer/viewer.js` constructor, `initThree`, `loop` | `src/viewer/viewer.ts` | Same WebGL2 setup, resize observer, loop and URL settings. Added idempotent `destroy()`. | `tests/react/viewer-lifecycle.test.ts`, browser suite | `IMPROVED` |
| Scene switch and listener ownership | `src/viewer/Scene.js`, `setScene` | `src/core/Scene.ts`, `src/viewer/viewer.ts` | Current dispatches `cancel_insertions`, clears drag, detaches/attaches scene listeners. | `viewer-lifecycle`, browser scene-swap test | `IMPROVED` |
| Point cloud add/remove | `Scene.addPointCloud`; legacy had no remove helper | `Scene.addPointCloud`, `removePointCloud`, `removeAllPointClouds` | Added removal/disposal; retained reload path. | `tests/core/octree-lifecycle.test.ts` | `IMPROVED` |
| View math (`lookAt`, pan, translate, clone) | `src/viewer/View.js` | `src/core/navigation/View.ts` | Same algorithm. No dedicated assertions. | — | `NOT_TESTED` |
| URL settings (`pointSize`, `fov`, `edl*`, `background`, position/target, material) | `viewer.js` `loadSettingsFromURL` | `viewer.ts` `loadSettingsFromURL` | Same keys and parsing. | — | `NOT_TESTED` |
| Public enum numeric protocol | `defines.js` | `core/types.ts` | `ClipMethod` was restored to 0/1; `CameraMode` remains reordered (`PERSPECTIVE=0`, legacy `ORTHOGRAPHIC=0`) but is only used through the enum, never a shader/serialization protocol. | `parity-regressions` (clip protocol) | `INTENTIONAL_CHANGE` |
| Project save/load | `src/viewer/SaveProject.js`, `LoadProject.js` | `src/viewer/SaveProject.ts`, `LoadProject.ts` | Save version 2.0 matches. Restored measurement `kind`/`display`/`latlon`, perpendicular normal as third point, and annotation `link`; these were absent after the refactor. | `tests/core/parity-regressions.test.ts` | `IMPROVED` |
| Map view | `src/viewer/map.js` | `src/viewer/map.ts` | Same layers/tools, jQuery removed. No automated map test. | — | `NOT_TESTED` |
| Profile window | `src/viewer/profile.js` | `src/viewer/profile.ts`, `src/react/ProfileViewer.tsx` | Headless profile engine + React window; lifecycle ownership implemented. | `tests/react/profile-window.test.ts`, browser suite | `IMPROVED` |
| Utility API and camera extensions | `src/utils.js`, `src/extensions/*` | `src/core/utils/Utils.ts`, `CameraExtensions.ts` | `zoomTo`, ray-plane and helpers preserved. `findClosestGpsTime` was missing while `Viewer.moveToGpsTimeVicinity` called it; restored and null-guarded. | `parity-regressions` | `IMPROVED` |
| `Utils.getMeasurementIcon` | `src/utils.js` | absent | Legacy sidebar helper only; the React UI uses its own icon map. | — | `MISSING` |

### Octree streaming, LOD and visibility

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Octree node hierarchy, `getChildren`, visibility texture | `src/PointCloudOctree.js` | `src/core/octree/PointCloudOctree.ts` | Same hierarchy and child ordering; added reusable child target. | `octree-children`, `visibility` | `VERIFIED_PARITY` |
| Hierarchy/geometry loading (Potree 1 and 2) | `src/loader/POCLoader.js`, `src/modules/loader/2.0/*` | `src/core/loader/POCLoader.ts`, `OctreeLoader.ts` | Current uses `fetch`, abortable requests, worker decoding. | `gis-math` (POC parse), browser suite (potree1/2, LAS/LAZ node attributes) | `IMPROVED` |
| Node load dedup, cancellation, eviction | `PointCloudOctreeGeometryNode.load` | `PointCloudOctreeGeometry.ts` + `PointCloudOctree.dispose`/`abortLoading` | Eviction is reloadable; terminal destroy refuses reload; LRU release. | `octree-lifecycle`, `loader-cancellation` (concurrent work), `visibility` | `IMPROVED` |
| Point budget and LOD traversal | `src/Potree_update_visibility.js` | `src/core/rendering/Potree_update_visibility.ts` | Budget gate and priority queue preserved; index alignment fixed. | `visibility` | `IMPROVED` |
| Visibility cache isolation | not present (single global cache) | `visibility.ts` | Adds per-point-cloud identity/transform checks; cross-viewer replay test. | `visibility` | `IMPROVED` |
| Visibility texture encoding | `computeVisibilityTextureData` | same class | Same child offsets and log2 density; invalid densities write 100. | `visibility` | `VERIFIED_PARITY` |
| Profile-driven node updates | `ProfileRequest.update` | `src/core/tools/ProfileRequest.ts` | Same hierarchy-step/depth gating. | `profile-request` | `VERIFIED_PARITY` |
| Synchronous `getPointsInProfile`/`getProfile` API | `PointCloudOctree.js` lines 550–663 (constructs `ProfileRequest` with wrong arguments) | `PointCloudOctree.ts` lines 542–622 (same defect) | **Inherited defect, not a refactor regression.** Callback path is correct; the synchronous path passes `(start,end,width,depth)` to `(pointcloud,profile,maxDepth,callback)` and reads a non-existent `boundingBox`. Unchanged because a fix changes the public API. | none | `NOT_TESTED` (known defect) |
| COPC/EPT floating origin | absolute node translation | same | Documented limitation L2; bounds are absolute. | `gis-math` | `VERIFIED_PARITY` (limitation) |

### Rendering, EDL, materials and shaders

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Standard point renderer | `src/PotreeRenderer.js` | `src/core/rendering/PotreeRenderer.ts` | Same draw path; added shader/UBO/VBO/VAO caches and refcounted textures. | `renderer-resources`, browser suite | `IMPROVED` |
| EDL renderer and shaders | `src/viewer/EDLRenderer.js`, `src/materials/shaders/edl.*` | `src/core/rendering/EDLRenderer.ts`, `shaders/edl.*` | Line-for-line equivalent pass order, render targets and uniforms. No test enables EDL rendering. | — | `PENDING_PC_VERIFICATION` |
| HQ splat renderer | `src/viewer/HQSplatRenderer.js` | `src/core/rendering/HQSplatRenderer.ts` | Same depth/attribute passes; added per-cloud material disposal/reset. Lifecycle is tested; the visual output still needs GPU capture. | `hqsplat-lifecycle` | `IMPROVED` |
| Clip boxes, clip spheres, clip polygons | `PotreeRenderer.js` clip uniforms | `PotreeRenderer.ts` | Same matrices, polygon NDC tests and clip task/method logic. | `gis-math` (geometry), browser clip-volume insertion | `VERIFIED_PARITY` |
| Shader base (`pointcloud.vert/frag`, EDL, blur, normalize, shadow map) | `src/materials/shaders/*` | `src/core/materials/shaders/*` | Ported to separate raw imports; no inline strings. Differences limited to module syntax and WebODM additions below. | `material-defines`, classification tests, browser render | `VERIFIED_PARITY` |
| Point material API | `src/materials/PointCloudMaterial.js` | `src/core/materials/PointCloudMaterial.ts` | All accessors/uniforms ported; typo `elevationGradientRepat` corrected to `elevationGradientRepeat`. | `material-defines`, `classification`, `gis-math` | `IMPROVED` |
| Classification LUT/gradient textures | `PointCloudMaterial.recomputeClassification`, `ClassificationScheme`, `Gradients` | same | LUT initialises with visible ASPRS palette and updates on hide/recolour. | `classification`, browser classification filter | `VERIFIED_PARITY` |
| WebODM GPU crop vertices (`cropVertices`, `uCropVertices`, `pointInCropPolygon`) | WebODM sync commit `24a7a589` in `pointcloud.vs`, `PotreeRenderer.js`, `PointCloudMaterial.js`, `HQSplatRenderer.js` | absent | No material field, shader uniform/function, renderer upload, or HQ propagation. | — | `MISSING` |
| WebODM clip selection/highlight (`clipSelected`, `clipHighlight`) | `24a7a589` | absent | No uniforms or shader colouring of selected/highlighted clip boxes. | — | `MISSING` |
| WebODM `max_clippolygon_vertices` | `24a7a589` | absent | Shader still supports 8 vertices per polygon; larger polygons cannot clip. | — | `MISSING` |
| WebODM node fade-in (`uFade`) | `24a7a589` | absent | No per-node fade start or `uFade` uniform. | — | `MISSING` |
| Material lifecycle | legacy leaked material caches | current `watchMaterial`/`releaseMaterial` | Shared textures refcounted per slot; teardown verified. | `renderer-resources`, `hqsplat-lifecycle` | `IMPROVED` |

### Picking and selection

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Ray/node prefilter and deepest-node descent | `PointCloudOctree.nodesOnRay`, `deepestNodeAt` | same | World sphere/`matrixWorld`, AABB containment. | `gis-math` | `VERIFIED_PARITY` |
| GPU pixel-readback `PointCloudOctree.pick` | `PointCloudOctree.js` `pick` | `PointCloudOctree.ts` `pick` | Same scissor/readPixels/window search and attribute reconstruction. Requires a live WebGL target. | none | `PENDING_PC_VERIFICATION` |
| Tool picking (`Utils.getMousePointCloudIntersection`) | `src/utils.js` | `Utils.ts` | Used by measurement/profile/volume insertion; browser insertion tests pass. | browser suite | `VERIFIED_PARITY` |
| Point inspector attribute table | `src/viewer/PropertyPanels/PointPanel.js` (coordinates + all attributes) | absent | Point measurements show coordinates/labels, but no panel enumerates picked-point attributes. | browser point insertion only | `MISSING` |

### Classification and filters

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| ASPRS classification palette and hide/recolour | `ClassificationScheme.js`, material LUT | same | Immediate texture update. | `classification` | `VERIFIED_PARITY` |
| Classification visibility API (`setClassifications`, `setClassificationVisibility`, invert) | `viewer.js` | `viewer.ts` | Same semantics; React panel is consistent in both directions. | browser UI classification test | `VERIFIED_PARITY` |
| Return-number / number-of-returns / GPS-time / point-source filters | `viewer.js` setters | `viewer.ts` setters + shader uniforms | Present and wired to uniforms; no unit test of the four range filters. | — | `NOT_TESTED` |
| LAS classification byte and flags | legacy worker read class/scan byte ambiguously | `decodeLas`, `lasClassification` | Legacy 0–3 formats now split class bits 0–4 and synthetic/key-point/withheld bits 5–7 instead of returning class 130 for `0x82`. | `las-classification`, `gis-math` | `IMPROVED` |

### Camera, navigation, mouse, keyboard, touch

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Orbit / first-person / Earth / Geo / device-orientation / VR controls | `src/navigation/*.js` | `src/core/navigation/*.ts` | Same control algorithms and mouse/wheel/key handlers. | — | `NOT_TESTED` |
| Cesium camera synchronization | `src/navigation/CesiumControls.js` | `src/core/navigation/CesiumControls.ts`, React overlay | Push/pull sync, heading/pitch/FOV math and guarded projection. | `gis-crs-cesium`, `react/cesium-*` | `IMPROVED` |
| Navigation cube and compass | `src/viewer/NavigationCube.js`, `src/utils/Compass.js` | `core/navigation/NavigationCube.ts`, `core/tools/Compass.ts` | Same cube faces/compass geometry; DOM jQuery removed. | — | `NOT_TESTED` |
| Mouse selection, hover, drag/drop | `InputHandler.js` | `InputHandler.ts` | Same listeners and drag lifecycle; insertion tests exercise mouse down/up and object drop. | browser UI insertion tests | `VERIFIED_PARITY` |
| Keyboard shortcuts (Delete, Escape, WASD) | `InputHandler.js`, controls | same | Delete/Escape exercised; navigation keys not. | browser Escape only | `NOT_TESTED` (partial) |
| Touch tool drag/drop | `InputHandler.js` | `InputHandler.ts` | Touch start/move/end preserve a tool-owned drag and dispatch drop to the object. | browser touch placement test | `VERIFIED_PARITY` |
| WebODM touch-to-mouse synthesis and 600 ms long-press (right click) | `24a7a589` `InputHandler.js` | absent | No `touchMouse`/`touchStart` state, synthetic mouse events, or long-press right button. | — | `MISSING` |
| WebODM two-finger pan while zooming | `24a7a589` `OrbitControls.js` | `OrbitControls.ts` | Two-finger gesture only adjusts radius, no `panDelta` translation. | — | `MISSING` |

### Measurements, profiles, volumes, clipping, annotations

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Distance/height/angle/area/circle/azimuth math | `src/utils/Measure.js` | `src/core/tools/Measure.ts`, `MeasurementEngine.ts` | 3D fan area, zero-length angle guard, circle radius guard, unit scaling. | `measure`, `gis-math` | `VERIFIED_PARITY` |
| Measurement labels and unit conversion | `Measure.update` | same | Restored the `LengthUnits` object shape (`code`, `unitspermeter`) and `FEET_US`; before the fix a viewer/scene unit assignment produced `NaN` labels. | `parity-regressions`, browser measurements | `IMPROVED` |
| Measuring tool insertion/cancel/max markers | `src/utils/MeasuringTool.js` | `src/core/tools/MeasuringTool.ts` | Mouse and touch paths; placeholder cleanup. | browser UI distance/profile/point insertion and Escape | `VERIFIED_PARITY` |
| Measurement React panel and object inspector | legacy jQuery property panels | `src/react/MeasurementPanel.tsx`, `SelectedObjectInspector.tsx` | Tool selection and deletion moved to React. Legacy per-kind panels not fully reproduced. | browser UI | `INTENTIONAL_CHANGE` |
| WebODM roof label and perpendicular-distance visual (normal fit, dashed guide/edge, label) | `24a7a589` `Measure.js` | only numeric `getPerpendicularDistance`/`setNormal` | No `kind === 'roof'` label, no `perpendicularEdge`/guide rendering, no camera-based normal fitting. | numeric tests only | `MISSING` |
| Profile extraction (width, cut plane, mileage, attributes) | `src/ProfileRequest.js` | `src/core/tools/ProfileRequest.ts` | Exact segment plane/mileage and per-attribute copy. | `profile-request`, `gis-math` | `VERIFIED_PARITY` |
| Profile tool and window | `src/utils/ProfileTool.js`, `viewer/profile.js` | `ProfileTool.ts`, `viewer/profile.ts`, `ProfileViewer.tsx` | Profile sampling, SVG/canvas view and closing are exercised. | `profile-window`, browser profile flow | `IMPROVED` |
| Profile display units (coordinates, mileage, axes) | `24a7a589` `viewer/profile.js` | absent | Profile view prints raw metres; no `lengthUnitDisplay` conversion in the React viewer. | — | `MISSING` |
| Profile CSV/DXF/LAS export | legacy sidebar exported selected measures | `ProfileViewer` + `Exporters` | Headless exporters with source CRS and offset handling. | `profile-window` export test | `IMPROVED` |
| Box/sphere volume math and raycast | `src/utils/Volume.js` | `src/core/tools/Volume.ts` | Same formulas; sphere label visibility converges through `VolumeTool.update`. | `gis-math`, `measure` | `VERIFIED_PARITY` |
| Volume tool insertion/cancel | `src/utils/VolumeTool.js` | `VolumeTool.ts` | Box clip volume and measurement insertion; Escape cleanup. | browser UI | `VERIFIED_PARITY` |
| Clipping tools (box, polygon, screen) | `src/utils/ClippingTool.js`, `ClipVolume.js`, `PolygonClipVolume.js` | `core/tools/ClippingTool.ts`, `ClipVolume.ts`, `PolygonClipVolume.ts` | Same insertion, camera matrices and offset handling. | `gis-math`, browser clip volume | `VERIFIED_PARITY` |
| Clip task/method protocol | `defines.js` `ClipMethod` 0/1 | `core/types.ts` | **Fixed:** enum had drifted to 1/2 while `pointcloud.vert` still defines 0/1, so the default `INSIDE_ANY` was rendered as `INSIDE_ALL`. | `parity-regressions` (protocol), `visibility` | `IMPROVED` |
| WebODM clip crop/highlight/fade | `24a7a589` | absent | See rendering table. | — | `MISSING` |
| Annotation CRUD, hierarchy, title/description | `src/Annotation.js` | `src/core/tools/Annotation.ts` | Same hierarchy and events, DOM helpers instead of jQuery. | browser annotation insertion/cancel | `VERIFIED_PARITY` |
| Annotation link | `24a7a589` `Annotation.js`, Save/Load | `Annotation.ts` + Save/Load | Restored `link` field, safe http(s) open with external-host confirmation, project round-trip. | `parity-regressions` | `IMPROVED` |
| Annotation click-to-open description and inline title/description editing | `24a7a589` | absent | Description is shown/hidden only through other UI; no dblclick editing or outside-click close. | — | `MISSING` |
| AnnotationPOV marker/frustum + `viewer.markerScene` | `24a7a589` `viewer.js` | absent | No line-frustum marker in an overlay scene. | — | `MISSING` |
| `AnnotationTool.startLookAt` | `24a7a589` `AnnotationTool.js` | absent | POV target cannot be dragged with the guide line. | — | `MISSING` |
| Camera animation `stop`/`onPlay` | `24a7a589` `CameraAnimation.js` | `CameraAnimation.ts` | **Fixed:** stop removes only playback listener, restores prior visibility, and `play()` restarts without stacking listeners. | `parity-regressions` | `IMPROVED` |

### Scene hierarchy and React UI

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Scene hierarchy with groups and visibility | `viewer/sidebar.js` jstree | `src/react/SceneTree.tsx`, `panels/LayersPanel.tsx` | Collapsible groups, eye toggles, selection. Covers point clouds, measurements, volumes, profiles, annotations. | browser UI layers/scene counts | `IMPROVED` |
| Hierarchy nodes for oriented images, 360 images, geopackages, shapefile children, camera | `sidebar.js` | absent | Current `LayersPanel` does not create these groups/nodes. | — | `MISSING` |
| Toolbar: navigation, display, measurement, clipping, annotations, POV | `sidebar.js` tool icons | `src/react/FloatingToolbar.tsx` | Same tool set in grouped React toolbar; browser exercises each group and cancellation. | browser UI | `IMPROVED` |
| Point cloud property controls | `sidebar.js` material section | `PointCloudPropertyPanel.tsx`, `SettingsPanel.tsx` | Size/min size/shape/colour attribute/gradient/opacity/EDL/background; modern React layout replaces the jQuery panels. | browser settings/classification | `INTENTIONAL_CHANGE` |
| Legacy material controls not reproduced | `sidebar.js` material section | `PointCloudPropertyPanel.tsx` | ATTENUATED sizing, RGB/intensity/elevation weights, brightness/contrast/gamma, matcap, splat-quality toggle and length-unit controls are absent. | — | `MISSING` |
| Hierarchical filter sliders (return number, number of returns) | `src/viewer/HierarchicalSlider.js`, `sidebar.js` | absent | The viewer range-filter API exists, but the dual-level slider component and its sidebar wiring were not ported. | — | `MISSING` |
| Classification filter panel | `sidebar.js` classification list | `ClassificationFilterPanel.tsx` | Checkbox, invert, all/none, colour picker; synchronised with viewer. | browser UI | `IMPROVED` |
| Settings drawer | legacy scattered sidebar controls | `SettingsPanel.tsx` | Point budget, FOV, min node size, move speed, bbox, freeze, EDL, background. | browser UI | `IMPROVED` |
| Profile viewer overlay | `viewer/profile.html` + jQuery window | `ProfileViewer.tsx` | Canvas profile, export, close ownership. | `profile-window`, browser | `IMPROVED` |
| Cesium and oriented-image overlays | legacy examples only | `CesiumPotreeOverlay.tsx`, `OrientedImageOverlay.tsx`, runtime modules | React overlays with lifecycle guards. | `react/cesium-*`, `react/cleanup-insertions` | `IMPROVED` |
| Legacy fixed sidebar / property panels | `viewer/sidebar.html`, `sidebar.js`, `PropertyPanels/*` | deleted | Deliberate replacement by floating React UI; no `#potree_sidebar_container` in the DOM. | browser UI asserts absence | `INTENTIONAL_CHANGE` |

### Loaders, workers and exporters

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Potree 1 `cloud.js` / POC | `src/loader/POCLoader.js` | `src/core/loader/POCLoader.ts` | Same metadata fields, offset subtraction, LAS/LAZ point attributes. | `gis-math`, browser potree1/las/laz | `VERIFIED_PARITY` |
| Potree 2 `metadata.json` | `src/modules/loader/2.0/*` | `src/core/loader/OctreeLoader.ts`, `OctreeGeometry.ts` | Same hierarchy parsing; `fetch` and abort support. | browser potree2 | `VERIFIED_PARITY` |
| COPC | `src/loader/EptLoader.js` (`CopcLoader`) | `src/core/loader/EptLoader.ts` | `copc` npm package, range requests; failure propagation. | `loadpointcloud-errors`, browser copc | `VERIFIED_PARITY` |
| EPT binary / LAZ / Zstandard | `src/loader/EptLoader.js`, `loader/ept/*`, EPT workers | `EptLoader.ts`, `workers/ept/*` | Same schemas and decompression. | `workers/ept`, browser ept-bin/laz/zst | `VERIFIED_PARITY` |
| LAS and LAZ point records | `src/loader/LasLazLoader.js`, `workers/LAS*` | `LasLazLoader.ts`, `workers/las/*` | Full-file LAZ protocol, header parse, strided reads; rejects LAS 1.4 formats 6–10 with a clear message. | `workers/las`, `workers/laz`, browser laz-direct | `IMPROVED` |
| Direct file loading vs node loading | legacy `LasLazLoader` used only by POC nodes | same plus exported full-file API | Current exposes parse/read/open APIs; no viewer URL dispatch for `.las`/`.laz` (also absent in legacy). | `workers/las`, `workers/laz` | `IMPROVED` |
| Arena4D `.vpc` | `src/arena4d/*`, dispatch in `Potree.js` | `src/core/arena4d/*`, dispatch in `core/index.ts` | Classes were ported but `loadPointCloud` rejected `.vpc`; dispatch restored without rewrapping as an octree. `Viewer.updateMaterialDefaults` also assumed `getAttribute`, which Arena4D lacks; that handoff is now guarded and tested with the real class. **The live `.vpc` server, full viewer startup and kd-tree rendering remain unexercised — this row is not full parity.** | `vpc-routing` (mock), `vpc-handoff` (real class + viewer method) | `NOT_TESTED` |
| GeoPackage | `src/loader/GeoPackageLoader.js` | `src/core/loader/GeoPackageLoader.ts` | Injected module API; no fixture parse test. | `workers/geopackage-injection` | `NOT_TESTED` (full data path) |
| Shapefile | `src/loader/ShapefileLoader.js` | `src/core/loader/ShapefileLoader.ts` | npm `shapefile` module, same feature conversion. | — | `NOT_TESTED` |
| `loadPointCloud` dispatch and failures | `src/Potree.js` | `src/core/index.ts` | Format detection plus rejection/callback propagation; `.vpc` restored. | `loadpointcloud-errors`, `vpc-routing`, browser formats | `IMPROVED` |
| Worker warmup | `Potree.js` warmed decoder workers on first load | lazy registration in `runtime.ts` | Workers start on first use; fewer idle workers, no functional difference. | `workerPool` | `INTENTIONAL_CHANGE` |
| Worker pool lifecycle | `src/WorkerPool.js` | `src/core/runtime/WorkerPool.ts` | Registered factories, error on unavailable worker, recycle, discard, terminate all. | `workers/workerPool`, `workers/dem-runtime` | `IMPROVED` |
| Embedded blob workers | legacy separate script files | `workers/embeddedWorkers.ts`, `workerScope.ts` | Inline sources generated from shared modules. | `workers/embedded` | `IMPROVED` |
| DEM worker | `src/workers/DEMWorker.js` | `src/workers/dem/computeDem.ts` | Fixed bounding-box minimum origin and skips out-of-box samples. | `workers/dem-runtime`, `gis-math` | `IMPROVED` |
| CSV exporter | `src/exporter/CSVExporter.js` | `Exporters.toCSV` | Headless typed points, RFC 4180 escaping, optional columns/precision; WebODM window-based field skipping replaced by explicit input. | `exporters-csv`, `profile-window` | `INTENTIONAL_CHANGE` |
| DXF exporter (3D/2D profile) | `DXFExporter.js`, `DXFProfileExporter.js` | `Exporters.toDXF` | R12 header, 2D vertex flag fixed, sanitised layers. | `exporters-dxf` | `IMPROVED` |
| GeoJSON exporter | `GeoJSONExporter.js` | `Exporters.toGeoJSON` | RFC 7946 winding/order, injected CRS transform, bounds guard. | `exporters-geojson`, `gis-crs-cesium`, `sidebar-geojson` | `IMPROVED` |
| LAS exporter | `LASExporter.js` | `Exporters.toLAS` | LAS 1.2/format 2, int32 overflow rejection, large-coordinate offset, return counters. | `exporters-las` | `IMPROVED` |

### Cesium and WebODM integration

| Feature | Legacy reference | Current implementation | Difference / evidence | Tests | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Cesium viewer to Potree camera sync | `src/navigation/CesiumControls.js` | `CesiumControls.ts`, `computeCesiumCameraFrame` | Explicit CRS/UTM options, vertical/horizontal FOV, heading/pitch, fly-to height, project failure guard. | `gis-crs-cesium`, `react/cesium-projection`, `react/cesium-overlay-runtime` | `IMPROVED` |
| Cesium React overlay | legacy example wiring | `CesiumPotreeOverlay.tsx`, `cesiumOverlayRuntime.ts` | Declarative overlay, cancellation-safe loads, frame-loop disposal. | `react/cesium-*` | `IMPROVED` |
| WebODM `FEET_US` unit (`ft (US)`, 3937/1200) | `24a7a589` `defines.js`, `viewer.js`, exporters | `core/types.ts`, `viewer.ts` | **Fixed:** restored the unit object and conversion; previously enum strings had no `unitspermeter`, producing `NaN` labels. `'ft (US)'` now settable. | `parity-regressions`, browser measurements | `IMPROVED` |
| WebODM `scriptPath` query/hash strip | `24a7a589` `Potree.js` | `core/runtime/runtime.ts` | Strips `?` and `#` from module/current-script URLs. | — | `VERIFIED_PARITY` (inspection) |
| WebODM measurement kind/display/latlon and perpendicular third point | `24a7a589` `SaveProject.js`/`LoadProject.js` | `SaveProject.ts`/`LoadProject.ts`/`Measure.ts` | **Fixed:** round-trip and normal restore. | `parity-regressions` | `IMPROVED` |
| WebODM annotation link | `24a7a589` | `Annotation.ts` + Save/Load | **Fixed:** property, DOM link, safe open, round-trip. | `parity-regressions` | `IMPROVED` |
| WebODM camera-animation stop/onPlay | `24a7a589` | `CameraAnimation.ts` | **Fixed:** see measurements table. | `parity-regressions` | `IMPROVED` |
| WebODM touch-mouse / 600 ms long-press | `24a7a589` `InputHandler.js` | absent | `MISSING`; see navigation table. | — | `MISSING` |
| WebODM two-finger pan | `24a7a589` `OrbitControls.js` | absent | `MISSING`; see navigation table. | — | `MISSING` |
| WebODM GPU crop/clip highlight/max polygon/fade | `24a7a589` shaders + renderers | absent | `MISSING`; see rendering table. | — | `MISSING` |
| WebODM profile display units | `24a7a589` `viewer/profile.js` | absent | `MISSING`; see profiles table. | — | `MISSING` |
| WebODM CSV field skipping / mileage unit scaling | `24a7a589` `CSVExporter.js` (window globals) | typed `Exporters.toCSV` options | Legacy coupled export to `window.viewer`; current exporter is headless and callers pass mileage/units. | `exporters-csv` | `INTENTIONAL_CHANGE` |
| WebODM splat-quality UI toggle | `24a7a589` `sidebar.js` (`useHQ`) | `viewer.useHQ` exists, no React control | Programmatic `useHQ`/URL `quality` works; UI toggle absent. | — | `MISSING` (UI) |

## Defects fixed in this audit

| ID | Defect | Evidence before fix | Fix | Regression test |
| :--- | :--- | :--- | :--- | :--- |
| P1 | `LengthUnits` had been changed to string enum values while `Measure`, `ProfileWindow` and `VolumeTool` read `.code`/`.unitspermeter`; selecting a unit produced `NaN` labels. `FEET_US` was also missing. | `Measure.update` divides by `undefined`; `core/types.ts` enum strings. | Restored `{code, unitspermeter}` unit objects, `FEET_US = 3937/1200`, `Scene` defaults and viewer `'ft (US)'` switch cases. | `parity-regressions.test.ts` (US survey foot label and Scene-added measure) |
| P2 | `ClipMethod` enum values were 1/2 while the shader protocol is 0/1, so the default `INSIDE_ANY` behaved as `INSIDE_ALL`. | `core/types.ts` vs `pointcloud.vert` `#define CLIPMETHOD_*`. | Restored 0/1 values. | `parity-regressions.test.ts` protocol assertion |
| P3 | `.vpc` datasets were rejected by `loadPointCloud`; Arena4D classes existed but were unreachable through the public loader. The viewer then called `getAttribute` on the non-octree cloud and would throw on the first visible frame. | `core/index.ts` unsupported-format branch; `viewer.ts` `updateMaterialDefaults`. | Added Arena4D dispatch without rewrapping, and guarded the intensity-attribute lookup. End-to-end `.vpc` viewer startup/rendering is still not verified (no live fixture). | `vpc-routing.test.ts`, `vpc-handoff.test.ts` |
| P4 | `Viewer.moveToGpsTimeVicinity` called `Utils.findClosestGpsTime`, which did not exist after the refactor. | `viewer.ts` call site, no `Utils.ts` definition. | Ported the helper with typed geometry access and a null guard. | `parity-regressions.test.ts` (two cases) |
| P5 | `CameraAnimation` had no `stop()`/`onPlay`; replaying stacked update listeners and could not restore visibility. | Reference `24a7a589`; current `play` used a local closure. | Added `onPlay`/`wasVisible`, restart-safe `play()`, listener-removing `stop()`. | `parity-regressions.test.ts` |
| P6 | Save/Load project dropped WebODM measurement `kind`/`display`/`latlon` and perpendicular normal, and annotation `link`. | Reference `24a7a589`; current serializers missing fields. | Restored serialization/deserialization and the `Annotation` link API/UI. | `parity-regressions.test.ts` |

## Unresolved `MISSING` / `REGRESSION` items

No unresolved `REGRESSION` found after P1–P6. The following remain `MISSING` and are not silently
covered by parity:

1. **WebODM touch-to-mouse + 600 ms long-press** (`InputHandler.ts`). Mobile annotations/tools
   rely on this in the reference branch. It was not restored because it intersects the newer
   tool-owned touch drag lifecycle and needs real-device verification.
2. **WebODM two-finger pan** (`OrbitControls.ts`).
3. **WebODM crop vertices, clip selection/highlight, >8-vertex clip polygons and node fade**
   (`pointcloud.vert`, `PotreeRenderer.ts`, `PointCloudMaterial.ts`, `HQSplatRenderer.ts`).
4. **WebODM roof label and perpendicular-distance visual**; only the numeric perpendicular API
   exists (`Measure.getPerpendicularDistance`/`setNormal`).
5. **Annotation POV marker/frustum (`markerScene`), `AnnotationTool.startLookAt`, click-to-open
   description and inline title/description editing.**
6. **Profile display units** in the React profile viewer.
7. **Point inspector attribute table** and the legacy per-kind measurement/volume property panels
   (replaced by `SelectedObjectInspector`, which covers identity/delete but not every legacy field).
8. **Scene tree groups for oriented images, 360 images, geopackages, shapefile children and the
   camera node.**
9. **Splat-quality UI toggle** (the programmatic `useHQ` path exists).
10. **`Utils.getMeasurementIcon`** (legacy sidebar-only helper).
11. **Synchronous `PointCloudOctree.getProfile`/`getPointsInProfile`** remains the inherited
    broken API documented in `docs/acceptance/gis-correctness.md` (D9). The callback path is
    verified; fixing the sync path requires an API redesign, so it was not changed here.
12. **`HierarchicalSlider`** and the return-number filter sliders in the legacy sidebar.
13. **Arena4D `.vpc` end-to-end** — routing and the viewer attribute handoff are fixed and
    unit-tested, but no live `.vpc` server fixture was available to verify viewer startup,
    streaming and kd-tree rendering.

## Verification limits

- Pixel-readback picking (`PointCloudOctree.pick`) and EDL/HQ visual output need a real GPU or
  desktop browser; only shader/source parity was inspected. Marked `PENDING_PC_VERIFICATION`.
- Arena4D, GeoPackage and Shapefile live data fetches have no local fixtures; routing or module
  injection was tested with mocks, not end-to-end dataset parsing.
- The browser suite passed against `138c6b58` with the local changes and software WebGL.

## Parity delta after `b557c0cd` / `57a9465a`

This section supersedes the rows and unresolved items above that it names. Rows not listed here
keep their earlier status.

| Feature | Reference | Implementation | Evidence | Status |
| --- | --- | --- | --- | --- |
| WebODM touch-to-mouse synthesis + 600 ms right-button long press | `24a7a589` `InputHandler.js` | `InputHandler.ts` (synthesises mouse events, cancels on slop/lift/touchcancel/second finger/scene switch/destroy) | `tests/core/touch-navigation.test.ts` (10), browser touch volume placement | `VERIFIED_PARITY` |
| WebODM two-finger pan while zooming | `24a7a589` `OrbitControls.js` | `OrbitControls.ts` centroid pan + pinch zoom, gated by `controls.enabled` | `tests/core/touch-navigation.test.ts` | `VERIFIED_PARITY` |
| WebODM GPU crop vertices (`cropVertices`, `uCropVertices`) | `24a7a589` | `PointCloudMaterial.setCropPolygon`, `pointcloud.vert` model-space crop with double-precision origin, `PotreeRenderer` per-node offset, HQSplat `adoptCropPolygon` | `tests/core/clip-gpu-parity.test.ts` (incl. 5,000,000 m precision), benchmark `features` probe, browser shader compile | `VERIFIED_PARITY` (visual GPU output `PENDING_PC_VERIFICATION`) |
| WebODM clip selection/highlight | `24a7a589` | `setClipSelected`/`setClipHighlight` uniforms with legacy defaults preserved | `tests/core/clip-gpu-parity.test.ts`, benchmark `features` probe | `VERIFIED_PARITY` (visual GPU output `PENDING_PC_VERIFICATION`) |
| `max_clippolygon_vertices` 16 | `24a7a589` | `MAX_CLIPPOLYGON_VERTICES = 16` shared by material, shader and renderer; set-time range validation. The interactive clip tool keeps the legacy 8-vertex insertion cap | `tests/core/clip-gpu-parity.test.ts` | `INTENTIONAL_CHANGE` (tool cap kept at legacy 8) |
| Node fade dither (`uFade`) | `24a7a589` | renderer `WeakMap` per-node fade + hash dither discard | `tests/core/clip-gpu-parity.test.ts` | `VERIFIED_PARITY` |
| Annotation POV marker/frustum + `viewer.markerScene` | `24a7a589` `viewer.js` | `viewer.ts` builds a `Line2` frustum per annotation with `cameraPosition`/`cameraTarget`, renders through `markerScene`, disposes geometry/material | browser UI adds a POV annotation and renders | `VERIFIED_PARITY` (hardware visuals `PENDING_PC_VERIFICATION`) |
| Annotation click-to-open description and inline title/description editing | `24a7a589` | `Annotation.ts` dblclick contenteditable title/description, Enter/Escape commit, outside click closes | `tests/core/annotation-editing.test.ts` | `VERIFIED_PARITY` |
| Point inspector attribute table | `src/viewer/PropertyPanels/PointPanel.js` | `SelectedObjectInspector.tsx` renders world coordinates in the display unit plus read-only attribute rows ordered by `getAttributes` | `tests/react/selected-object-inspector.test.tsx` | `VERIFIED_PARITY` |
| Profile display units | legacy profile panel | `ProfileViewer.tsx` converts mileage/elevation and relabels axis ticks | `tests/react/profile-units.test.tsx`, `tests/react/display-units.test.ts` | `VERIFIED_PARITY` |
| Splat-quality UI toggle | legacy `useHQ` | `SettingsPanel.tsx` checkbox reads/writes the real `viewer.useHQ` field and explains unsupported clouds | `tests/react/settings-hq.test.tsx` | `VERIFIED_PARITY` |
| Synchronous `PointCloudOctree.getProfile`/`getPointsInProfile` | `PointCloudOctree.js` | `sampleProfile` streams loaded nodes via `getChildren()`, Z-up XY mileage with cumulative segment offsets, plus `project()`/`projectedBoundingBox` | `tests/core/profile-sync.test.ts` | `VERIFIED_PARITY` |

Resolved from the unresolved list above: items 1, 2, 3 (except the tool's legacy 8-vertex cap,
now intentional), 5 (marker/frustum, click-to-open and inline editing; `startLookAt` remains
missing), 6, 7, 9 and 11. Still open: `AnnotationTool.startLookAt`, roof label/perpendicular
visual, scene-tree groups for images/geopackages/shapefile/camera nodes,
`Utils.getMeasurementIcon`, `HierarchicalSlider`, per-kind legacy property panels, and live
Arena4D `.vpc` end-to-end.
