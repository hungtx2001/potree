# Public API and TypeScript contract review

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `e371c1af`.
Owned scope: `src/index.ts`, `src/core/index.ts`, `src/react/index.ts`,
`src/cesium/index.ts`, exported declarations, `tests/core/public-api.test.ts`,
`tests/consumer-api/`. Shared worktree: asset-resolution edits in `viewer.ts`,
`core/index.ts` and the consumer fixture tree were already present from other
workers and were left intact.

## Changed symbols

| Symbol | Change | Why |
| :--- | :--- | :--- |
| `pointBudget`, `framenumber`, `numNodesLoading`, `maxNodesLoading`, `scriptPath`, `resourcePath` (root entry) | Removed re-exports | They were `let`/`const` snapshots taken at module evaluation, never written again. `import { pointBudget }` could never observe `runtime.pointBudget` changes. `runtime.*` is the live contract (`docs/ARCHITECTURE.md`, all consumers/tests already use it). |
| `ViewerArgs.onPointCloudLoaded` | Typed `(event: PointCloudLoadedEvent) => void` | Was `(e: any) => void`. |
| `ViewerArgs.useDefaultRenderLoop` | Declared `?: boolean` | Constructor reads it; it was reachable only through the open `[key: string]: any` index signature. |
| `Viewer.pointCloudLoadedCallback` | Invoked on `pointcloud_added` | The option was stored but never called, so `new Viewer(el, { onPointCloudLoaded })` was silently dead. It now receives `{ type: 'pointcloud_loaded', target, pointcloud }` after the `Scene` event. |
| `ViewerEventMap`, `ViewerEvent`, `LoadedPointCloud`, `PointCloudLoadedEvent`, `Viewer` (declaration merge) | Added | Typed event overloads for every event `Viewer` dispatches (39 names), with the base `EventDispatcher` signature retained for custom names. |
| `Viewer.deleteSelection()` | `Array<Volume \| PolygonClipVolume \| Profile \| Measure \| ClipVolume \| Annotation>` | Was emitted as `never[]` because the implementation is under `@ts-nocheck`; runtime returns the removed objects. |
| `Viewer.getBoundingBox` | Defaulted/typed `PointCloudOctree[]`, returns `THREE.Box3` | Was a required `any` argument even though call sites and `Scene.getBoundingBox` default it. |
| `Viewer.promiseGuiLoaded` | `Promise<void>` | Was `Promise<unknown>`. |
| `Viewer.loadGUI` | `(callback?: () => void) => Promise<void>` | Callback was required `any`; runtime treats it as optional in `onGUILoaded`. |
| `Viewer.onGUILoaded` | `(callback: () => void) => void` | Callback contract. |
| `Viewer.loadPointCloud` | `(url: string, name?: string, callback?: (res: LoadPointCloudResult) => void, options?: LoadPointCloudOptions): Promise<LoadPointCloudResult>` | Was `(url: any, name: any, callback: any)`; callback is optional in the core loader. |
| `LoadedPointCloud`, `LoadPointCloudResult.pointcloud`, `LoadPointCloudOptions` | `PointCloudOctree \| PointCloudArena4D`; `{ signal?: AbortSignal }` | `pointcloud` was `any`, so the documented Quick Start had no type safety. `Scene.addPointCloud/removePointCloud/getBoundingBox` now accept the same union; `Scene.pointclouds` stays `PointCloudOctree[]` for the 97 existing Octree-typed consumers. |
| `Viewer.setLanguage` | `(lang: string): void`, warns once | Was a silent no-op (`typeof i18n` was never defined). No UI translations ship, so the method is documented as unsupported rather than pretending to switch i18n. |
| `loadPointCloud` options | 4th `LoadPointCloudOptions` argument with `signal` | Aborts the metadata `fetch` (`OctreeLoader`, `POCLoader`, `EptLoader`) and rejects with `AbortError`; node streaming is stopped by disposing the returned tree. |
| `usePotree` load effect | `AbortController` per effect | Aborts the pending metadata request on URL change/unmount and still disposes a late result. |
| React type exports | Added `PotreeSidebarProps`, `ProfileViewerProps`, `SelectedPointInfo`, `CesiumPotreeOverlayProps`, `ClassificationClass`, `ClassificationFilterPanelProps`, `MeasurementPanelProps`, `UsePotreeOptions`, `UsePotreeResult`, `PointCloudPropertyPanelProps`, `SelectedObjectInspectorProps`, `OrientedImageOverlayProps` | Components were exported without their prop/result types, so `tsc` consumers had to redeclare or reach into internals. |
| `tsconfig.json` | `exclude` adds `tests/consumer` | Independent packed-tarball consumer apps/specs (own `package.json`, Playwright globals) were being pulled into the library `tsc --noEmit` run by `tests/**/*.ts`. |

## API inventory

`d.ts` = emitted declaration, `impl` = source signature. Status is against the
documented use (README `Quick Start`, `Entry Points`, `SSR`, `docs/LIFECYCLE.md`,
`docs/ARCHITECTURE.md`) and reachability through a barrel.

| Symbol | Export path | Declaration | Doc reference | Status |
| :--- | :--- | :--- | :--- | :--- |
| `Viewer` | `.` (`src/viewer/viewer.ts`) | `class Viewer extends EventDispatcher` | README Quick Start | OK |
| `ViewerArgs` | `.` | `{ onPointCloudLoaded?, noDragAndDrop?, useDefaultRenderLoop?, [key: string]: any }` | none | OK (open index remains) |
| `ViewerEventMap` / `ViewerEvent` | `.` | typed 39-event map | none | OK (new) |
| `loadPointCloud` | `.` and `/core` | `(path, name?, callback?) => Promise<LoadPointCloudResult>` | README Quick Start, Headless | OK |
| `Scene` | `.` and `/core` | `class Scene extends EventDispatcher` | README Quick Start | OK |
| `Scene.addPointCloud/removePointCloud/removeAllPointClouds` | `.`/`core` | `PointCloudOctree` args | README | OK |
| `Scene.addMeasurement/addProfile/addVolume/addAnnotation` + removers | `.`/`core` | typed tool classes | LIFECYCLE | OK |
| `updatePointClouds`, `updateVisibility`, `markVisibilityDirty` | `.`/`core` | functions | README Headless | OK |
| `OrbitControls`, `FirstPersonControls`, `EarthControls`, `DeviceOrientationControls`, `VRControls`, `GeoControls` | `.`/`core` | classes | README camera/Cesium | OK |
| `InputHandler`, `View`, `NavigationCube`, `OrientedImageControls` | `.`/`core` | classes | tool matrix | OK |
| `CesiumControls`, `CesiumProjection`, Cesium type family | `.`/`core`/`/cesium` | classes/interfaces | README Cesium | OK |
| `MeasuringTool`, `MeasurementEngine`, `Measure`, `Distance/Area/Angle/VolumeResult` | `.`/`core` | classes/types | functional audit | OK |
| `ClippingTool`, `ClipVolume`, `PolygonClipVolume`, `ClipTask`, `ClipMethod` | `.`/`core` | classes/enums | tool matrix | OK |
| `ProfileTool`, `Profile`, `ProfileRequest`, `ProfileData`, `ProfileWindow`, `ProfileWindowController` | `.`/`core` | classes/types | README migration, LIFECYCLE | OK |
| `AnnotationTool`, `Annotation`, `AnnotationArgs` | `.`/`core` | classes/types | tool matrix | OK |
| `VolumeTool`, `BoxVolume`, `SphereVolume`, `Volume`, `VolumeArgs` | `.`/`core` | classes/types | tool matrix | OK |
| `TransformationTool`, `ScreenBoxSelectTool`, `Compass`, `TextSprite` | `.`/`core` | classes | tool matrix | OK |
| `PointCloudOctree`, `PointCloudMaterial`, `PointCloudTree`, geometry/Ept/Copc/Arena4D classes | `.`/`core` | classes | Headless example | OK |
| `Exporters`, `ExportablePoint`, `ExportableMeasurement`, `GeoJSON/CSV/DXF/LASOptions` | `.`/`core` | class/interfaces | README Exporters | OK |
| `runtime`, `workerPool`, `lru`, `RuntimeConfig`, `WorkerPool`, `LRU` | `.`/`core` | objects/classes | README, ARCHITECTURE | OK |
| `version`, `debug` | `.` | consts | none | OK (`version` duplicates `runtime.version` by value) |
| `PotreeViewer`, `PotreeViewerProps` | `/react` | React component/props | README React 19 | OK (see `onViewerReady` caveat) |
| `PotreeSidebar` + props | `/react` | component/props | README entry table | OK |
| `FloatingToolbar` + props, `LayersPanel` + props/`LayersTab`, `SettingsPanel` + props | `/react` | components/props | README React | OK |
| `ProfileViewer` + props, `CesiumPotreeOverlay` + props, `ClassificationFilterPanel` + props, `MeasurementPanel` + props | `/react` | components/props | README React | OK |
| `SceneTree`, `ToggleGroup`, `ModernSlider`, `ColorPicker`, icons | `/react` | components/types | none | OK |
| `PointCloudPropertyPanel`, `SelectedObjectInspector`, `OrientedImageOverlay` + props | `/react` | components/props | tool matrix | OK |
| `usePotree`, `usePotreeStore`, `UsePotreeOptions`, `UsePotreeResult` | `/react` | hook/types | README React | OK (cancellation claim mismatch, below) |
| `CesiumPotreeOverlay`, `CesiumControls` | `/cesium` | component/class | README Cesium | OK |
| `loadProject`, `saveProject` | `.` | functions `(viewer: any, data: any)` | migration/consumer | OK at runtime; viewer/data remain `any` |
| `Viewer.setCesiumViewer` | `.` | `(cesiumViewer: any, projection: any, cesiumLib?: any, options?: CesiumProjectionOptions)` | README Cesium | OK |
| `Viewer.destroy` | `.` | `(): void`, idempotent | LIFECYCLE | OK |
| `PointCloudOctree.dispose/destroy` | `.`/`core` | terminal/eviction pair | LIFECYCLE | OK |
| `Viewer.deleteSelection`, `handleDeleteKeyDown`, `ownsDeleteEvent`, `deleteOwnerRoot` | `.` | typed returns/guards | tool matrix | OK (return fixed) |
| GeoTIFF primitives (`GeoTIFF`, `Reader`, `Type`, `Tag`, `IFDEntry`, `GeoTIFFImage`, `Exporter`) | `/core` | classes/values via `export *` | none | Intentional broad util; `Exporter` name is easily confused with `Exporters` |
| Loader primitives (`NodeLoader`, `LasLazBatcher`, `BinaryLoader`, `POCLoader`, `OctreeLoader`, ...) | `/core` | classes/types via `export *` | none | Exported by design; no duplicate/ambiguous runtime name found |

## Follow-up: previously listed mismatches closed

- `usePotree` now owns an `AbortController` per load effect and aborts it on
  URL change/unmount. `loadPointCloud` accepts `{ signal }`, forwards it to the
  `metadata.json`/`cloud.js`/`ept.json` fetches, and rejects with `AbortError`.
  A late result is still disposed. README and `docs/LIFECYCLE.md` now say
  “aborts the pending metadata request … a late result is disposed” instead of
  claiming full network cancellation.
- `Viewer.setLanguage` is documented as unsupported in JSDoc (emitted to
  `.d.ts`) and README Known Limitations, and warns once at runtime instead of
  silently doing nothing. No i18n initialization was added because no UI string
  is translated; wiring i18next would claim support the UI cannot show.
- `LoadPointCloudResult.pointcloud` is now `PointCloudOctree |
  PointCloudArena4D`. `Scene.addPointCloud`, `removePointCloud` and
  `getBoundingBox` accept the union so the documented
  `viewer.scene.addPointCloud(pointcloud)` example still compiles; the
  `Scene.pointclouds` array remains `PointCloudOctree[]` because the rest of the
  engine (visibility, renderers, tools) is typed on octrees.

## Remaining doc / contract mismatches (not changed)

4. Runtime properties used by the shipped UI (`annotationTool`, `hqRenderer`,
   `useHQ`, `profileWindow`, `visibleAnnotations`) are not declared fields on
   `Viewer`; they remain reachable only through `[key: string]: any`. Adding
   them would expose internals as public contract, so they were left implicit.
5. `PotreeViewerProps.onViewerReady` stays `(viewer: any)`. The React browser
   fixture passes an explicitly narrowed `ViewerLike` handler; strict `Viewer`
   typing rejects it. `usePotree`’s `UsePotreeOptions.onViewerReady` remains
   `(viewer: Viewer)`.
6. Root `version` and `runtime.version` are separate objects with identical
   values; only `runtime.version`/`runtimeVersion` are live.

## Verification

```text
npx tsc --noEmit                     -> exit 0
npm run build                        -> built, declarations emitted (vite-plugin-dts)
npx vitest run tests/core/public-api.test.ts -> 15 passed
npx vitest run tests/core/public-api.test.ts tests/core/vpc-routing.test.ts tests/react/usePotree.test.tsx -> 22 passed
```

New coverage:

- `tests/react/usePotree.test.tsx` — asserts the per-effect `AbortSignal` is
  aborted on URL change and unmount while a late result is disposed.
- `tests/core/public-api.test.ts` — imports all four source barrels, checks the
  documented class/function values, asserts the root entry no longer exposes
  stale runtime snapshots (mutation goes through `runtime`), rejection paths of
  `loadPointCloud`, an already-aborted signal and an in-flight metadata
  `fetch` abort, `Scene` add/remove events and entity arrays, and the `Viewer`
  prototype surface.
- `tests/consumer-api/public-api.ts` — compile-only fixture through the
  `@hungtx2001/potree{,/core,/react,/cesium}` path aliases: typed event
  payloads, custom-event fallback, `@ts-expect-error` on mismatched event
  payloads, `ViewerArgs`, typed `LoadPointCloudResult.pointcloud` and
  `LoadPointCloudOptions.signal`, React props, hook option/result types, Cesium
  types.

`getBoundingBox` and `deleteSelection` type assertions are compile-level; the
GPU-bound `Viewer` callback path is not constructed in unit tests because
construction needs a WebGL 2 canvas. Existing browser fixtures exercise it.
