# 33 — Map Adapter Architecture

Status: design only. No production code in this document.
Baseline: `c066786d` (`refactor/npm-package`). Engine: VisoraQ (brand decision fixed).
Consumes: `31-GEOSPATIAL-CORE.md` (`SpatialFrame`, `CrsDefinition`, `VerticalDatum`) and
`32-CAMERA-SYNCHRONIZATION.md` (camera pose math). The pose type is named `ScenePose` here for
continuity; 32 owns its final definition. Where this document needs a type 32 has not fixed yet
it states the assumption and marks it `[ASSUMED]`.

CesiumJS is the first adapter, not the architecture. MapLibre GL JS, OpenLayers, Leaflet and
Google Maps are separate adapters with different camera and projection models; a 2D engine must
degrade to a defined interaction subset rather than pretend to be a globe.

## 1. Responsibility split

| Concern | Engine (Potree) | Adapter | Host app |
|---|---|---|---|
| Point-cloud data, LOD traversal, GPU upload | owns | never touches | passes URLs/manifests |
| Point-cloud rendering | owns (its own WebGL canvas) | positions/orders the Potree canvas over the engine surface | provides container |
| Globe/map, basemap, terrain mesh, imagery, 3D Tiles, vector tiles | never renders | owns via the map engine | configures sources |
| Camera pose | canonical pose in scene frame | converts canonical pose ↔ engine-native pose | may set initial view |
| Camera input (drag/orbit/zoom) | owns when it has the input lease | owns when it has the lease | no |
| Tool input (measure/clip/annotate) | owns tools | yields input to the tool lease | activates tools |
| Frame clock | one `update/render` tick | owns the loop while mounted | must not start a competing loop |
| Scene objects (clouds, annotations, measurements) | owns | receives visibility/order hints only | no |
| Map UI (attribution, credits, logo) | no | engine-owned, must remain visible | no |
| Entitlements | viewer/API boundary | no | no |

Hard rules:

1. The adapter never parses or renders point-cloud data. It must not import `src/core` loaders,
   materials, octree or shaders.
2. The engine never creates a second `requestAnimationFrame` loop while an adapter is mounted.
3. The canonical scene frame is owned by the engine; the adapter declares its own frame and the
   conversion it needs.
4. No adapter is imported by the root or `/core` entry. Adapters are leaf packages.

## 2. Layer model

```text
Host app
  └─ MapView (host DOM container)
       ├─ Potree canvas  (engine: point clouds, tools, selection, measurements)
       └─ Adapter surface (engine: globe or map, terrain, imagery, vector, 3D Tiles)
```

The two surfaces are siblings. They never share a WebGL context (an engine that gives direct
access to its context — Cesium, MapLibre, Google — could, but that would couple the point-cloud
renderer to another engine's GL state and is deliberately rejected; see `36-MULTI-VIEW.md`).

Layer classes the adapter registers. A layer record is engine-neutral; the adapter maps it to
native objects and returns a handle:

| Layer kind | Rendered by | Examples | Engine sync |
|---|---|---|---|
| `pointcloud` | Potree canvas | octree point cloud | adapter sets canvas z-order/visibility; no GPU work |
| `terrain` | adapter engine | quantized mesh, raster DEM | camera height/pivot and point-cloud clamping (see `35`) |
| `imagery` | adapter engine | XYZ, WMS, WMTS, MBTiles, PMTiles, COG-backed tiles | none beyond camera |
| `vector` | adapter engine | MVT, GeoJSON, WMS features | picking/selection may route to the engine |
| `tiles3d` | adapter engine | 3D Tiles tileset | optional occlusion/collision with the cloud |

Layer visibility and ordering are adapter-owned; the engine only exposes the corresponding
point-cloud layer handle. An adapter that cannot render a layer kind must return a typed
`capability-unsupported` error at registration, not silently ignore it (`§8`).

## 3. `MapAdapter` interface

Design-stage, minimal. All coordinates are engine scene coordinates unless a method says
otherwise. Types referenced here come from docs 31/32:

- `SpatialFrame` (31 §4.2): render CRS, immutable anchor, orientation, unit scale; converts
  CRS ↔ scene coordinates. It replaces any "scene frame/geo reference" struct in this document.
- `CrsDefinition` / `VerticalDatum` (31 §4.1): CRS identity, axis order, units, vertical kind.
- `ScenePose` (`[ASSUMED]`, 32): `{ position, target, up, fovDeg, aspect,
  projection: 'perspective'|'orthographic', orthoHeight? }`, all in the scene frame.
- `ScenePose`: `{ position, target, up, fovDeg, aspect, projection: 'perspective'|'orthographic',
  orthoHeight? }`, all in the scene frame.
- `SceneProjection`: exactly the `CesiumProjection` shape already used by the engine —
  `toMap.forward(lonLat) → sceneXY` and `toScene.forward(sceneXY) → lonLat`
  (`src/core/navigation/CesiumControls.ts:75-89`).

```ts
// @visoraq/map-adapter (types only; no engine imports)
import type { ScenePose, SceneProjection } from '@visoraq/core/scene';
import type { SpatialFrame } from '@visoraq/core/geospatial';

export type AdapterId = 'cesium' | 'maplibre' | 'openlayers' | 'leaflet' | 'google';

export interface AdapterCapabilities {
  readonly globe3d: boolean;          // curved-earth 3D
  readonly terrain: boolean;          // height surface
  readonly imagery: boolean;
  readonly tiles3d: boolean;
  readonly vectorTiles: boolean;
  readonly orthographic: boolean;     // true camera ortho, not "2D map"
  readonly renderOnDemand: boolean;   // explicit requestRender is respected
  readonly pickScene: boolean;        // engine can pick its own 3D objects
  readonly maxCameraModel: 'ecef-orbit' | 'planar-follow' | 'planar-only';
}

export interface AdapterSpatialFrame {
  /** What the engine's lon/lat projection converts into. */
  readonly kind: 'ecef' | 'web-mercator' | 'planar-crs' | 'screen';
  /** e.g. 'EPSG:3857', or the registered custom CRS name. */
  readonly crs?: string;
  readonly verticalDatum: 'ellipsoidal' | 'orthometric' | 'unknown';
  /** True when heights are metres and XY are metres in one metric frame. */
  readonly metric3d: boolean;
}

export interface ViewportInfo {
  readonly width: number;      // CSS px
  readonly height: number;
  readonly dpr: number;
  readonly projectionMatrix: Float32Array;   // engine → clip
  readonly viewMatrix: Float32Array;         // world → engine view
  readonly near: number;
  readonly far: number;
}

export type InputOwner = 'engine' | 'adapter' | 'tool';

export interface InputLease {
  readonly owner: InputOwner;
  /** Idempotent. Restores the previous owner; never silently drops a drag. */
  release(reason: InputReleaseReason): void;
}

export type InputReleaseReason =
  | 'tool-finished' | 'tool-cancelled' | 'mode-switch' | 'view-unmounted'
  | 'adapter-destroyed';

export interface LayerHandle {
  readonly id: string;
  setVisible(visible: boolean): void;
  setOrder(order: number): void;
  dispose(): void;
}

export type MapLayer =
  | { kind: 'pointcloud'; id: string; canvas: HTMLCanvasElement; visible?: boolean }
  | { kind: 'terrain'; id: string; source: TerrainSource; visible?: boolean }
  | { kind: 'imagery'; id: string; source: ImagerySource; opacity?: number; visible?: boolean }
  | { kind: 'vector'; id: string; source: VectorSource; visible?: boolean }
  | { kind: 'tiles3d'; id: string; url: string; visible?: boolean };

export type AdapterEvent =
  | { type: 'camera-changed'; pose: ScenePose; source: 'user' | 'api' | 'flight' }
  | { type: 'render'; frameTimeMs: number }
  | { type: 'input-owner-changed'; owner: InputOwner }
  | { type: 'layer-error'; layerId: string; error: AdapterError }
  | { type: 'error'; error: AdapterError }
  | { type: 'context-lost' } | { type: 'context-restored' };

export interface MapAdapter {
  readonly id: AdapterId;
  readonly capabilities: AdapterCapabilities;
  readonly spatialFrame: AdapterSpatialFrame;

  // lifecycle
  mount(container: HTMLElement, options: MountOptions): Promise<void>;
  unmount(): void;                         // detach DOM/listeners, keep resources cacheable
  destroy(): void;                         // release GPU + listeners; idempotent

  // camera — always canonical scene pose in/out, adapter converts internally
  getCamera(): ScenePose | null;
  setCamera(pose: ScenePose): void;
  /** Resolves when the flight completes; rejects with `flight-cancelled` on supersede/unmount. */
  flyTo(pose: ScenePose, options?: FlightOptions): Promise<void>;
  cancelFlight(): void;

  // input ownership
  acquireInput(owner: InputOwner): InputLease;

  // viewport / projection
  getViewport(): ViewportInfo;
  /** Adapter's own projection of a scene point to CSS pixels in this view. */
  project(scenePoint: readonly [number, number, number]): { x: number; y: number; visible: boolean };

  // layers
  addLayer(layer: MapLayer): LayerHandle;

  // events + frames
  on(listener: (event: AdapterEvent) => void): () => void;
  requestRender(reason: RenderReason): void;
  /** Adapter-driven frame hook. Exactly one registration per adapter instance. */
  setFrameHook(hook: FrameHook | null): void;
}

export interface MountOptions {
  frame: SpatialFrame;
  projection: SceneProjection;      // CRS ↔ engine lon/lat
}

export interface FrameHook {
  /** Called inside the adapter's own frame loop before it draws, or on demand. */
  update(deltaSeconds: number): void;
  /** Called after the adapter's camera changed, to redraw the Potree canvas. */
  render(): void;
}
```

Design constraints for the interface:

- `mount` is the only async lifecycle call; no async work in `setCamera`, `addLayer` or
  `render`. Source loading happens inside the adapter, errors surface as events.
- `getCamera`/`setCamera` are allocation-free after the first call
  (`frame.out` scratch pattern, same as `computeCesiumCameraFrame`,
  `src/core/navigation/CesiumControls.ts:159-190`).
- The interface deliberately has no `update()` on a free-running loop: an adapter that always
  animates calls the engine through `FrameHook`; an adapter that renders on demand calls it
  from `requestRender` coalescing. This is the one-frame-clock rule in `§7`.

## 4. Adapter matrix

Support levels: **Primary** = ship in the first SDK line; **Supported** = adapter contract
holds with documented limits; **Experimental** = camera sync only, not a product promise;
**Out of scope** = requires a different product (photorealistic vendor globe).

| Engine | Version / license | Camera model | CRS limits | 3D | Terrain | Imagery | Adapter level | Cannot sync with a perspective point-cloud camera |
|---|---|---|---|---|---|---|---|---|
| CesiumJS | 1.148.1, Apache-2.0 (registry read 2026-12-15) | ECEF WGS84, `position/direction/up`, heading/pitch/roll, perspective + orthographic frustum; `camera.flyTo` | Frame is WGS84/ECEF; engine holds local projected frame and injects `projection` (already implemented) | Globe + 2D/Columbus | Quantized mesh/heightmap via `CesiumTerrainProvider.fromUrl` | XYZ/WMS/WMTS/ArcGIS/OSM providers; no native vector tiles | **Primary** | Nothing structural; height is ellipsoidal only, vertical datum must be transformed (`35`) |
| MapLibre GL JS | 6.22.0, BSD-3-Clause | Center lng/lat + zoom + bearing + pitch; globe projection available; custom layer gets `modelViewProjectionMatrix`, `fov`, `nearZ/farZ` | Mercator world square by default; custom planar CRS supported but flat and no wrapping; no per-tile reprojection | Globe projection + pitched map | Raster DEM only (`raster-dem`: Mapbox Terrain RGB / Terrarium), terrain `exaggeration` | Raster/vector XYZ, WMS via `{bbox}`, GeoJSON | **Supported** (camera-follow + custom layer) | No free orbit around an arbitrary scene point; camera is a map camera. A true perspective orbit would require driving a custom layer camera, which loses map interaction. |
| OpenLayers | 10.11.0, BSD-2-Clause | `View` = center + resolution + rotation, default EPSG:3857; `animate()` | Arbitrary planar projection per `View`; 2D only | None (WebGL renderer is 2D; `ol-cesium` is the 3D bridge) | No terrain surface; hillshade/raster only | XYZ/WMS/WMTS/Vector tiles, many drivers | **Supported** (2D follow, no orbit) | No pitch, no camera ray from an arbitrary 3D pose; only center/scale/rotation. |
| Leaflet | 1.9.4, BSD-2-Clause | Center LatLng + zoom; CSS transform panes; `CRS.EPSG3857` default, `CRS.Simple` planar | Planar CRS, no rotation in core (plugin only), no 3D | None | None (plugins only) | XYZ/WMS/ImageOverlay | **Experimental** (2D follow) | No 3D camera at all. |
| Google Maps JS | WebGL Overlay View / 3D Maps, Apache-2.0 loader, service commercial | 2D vector map with tilt/heading (WebGL overlay) or separate `Map3DElement` with center/range/tilt/heading | Vendor map, vendor camera, proprietary tiles | 3D Maps is photorealistic vendor globe | Vendor terrain/3D tiles, no self-hosted terrain | Vendor tiles + `WebGLOverlayView` custom GL | **Out of scope** for self-hosted/offline; optional adapter only | Requires vendor data and ToS; cannot be the default and cannot honor self-hosted terrain. |
| Potree engine itself | this repo | Perspective/ortho `Scene.cameraP/cameraO`, orbit radius | Scene CRS from dataset manifest | WebGL point cloud | Consumes adapter surface only | n/a | canonical | n/a |

Evidence for the matrix is in `research/map-engines.md`. Items marked `[UNVERIFIED]` there do not
appear as positive claims here.

Notes that matter for the product decision:

- A 2D adapter is not a degraded globe; it is a different product mode. The host must choose
  `cameraModel: 'ecef-orbit'` or `'planar-follow'` at mount time and the UI must reflect it
  (e.g. no "orbit" gesture on a Mercator map).
- Cesium and MapLibre are the only two engines with a documented custom-GL path that can share
  their camera with a second renderer. OpenLayers and Leaflet have no documented 3D camera
  handoff; they can only mirror center/zoom.
- Google is excluded from the default distribution because it violates the no-paid-service
  requirement in `ARCHITECTURE.md §2` and `REPOSITORY-STRATEGY.md §1` (self-hosted, Cesium-ion-
  free). It may exist as an optional adapter for customers who already contract Google.

## 5. Camera / CRS contract

### 5.1 Frames

| Owner | Frame | Units |
|---|---|---|
| Dataset manifest (`28`) / `SpatialFrame` (`31 §4.2`) | Render CRS + immutable anchor + unit scale; vertical datum explicit | metres |
| Engine camera (`ScenePose`) | Scene frame, `+Z` up, yaw clockwise from `+Y` (`View` convention) | metres |
| Cesium adapter | ECEF WGS84; `positionWC/directionWC/upWC`; heading clockwise from north | metres |
| MapLibre adapter | Mercator world coordinates `[0,1]²` (or registered CRS world square); lng/lat at the API edge | world units / degrees |
| OpenLayers / Leaflet adapter | Planar view center in view projection units; resolution = CRS units per CSS px | metres / degrees |

Conversion is one-way per direction and lives in the adapter, using the injected
`SceneProjection`. Cesium already does this: ECEF → WGS84 cartographic → `projection.toScene`
and back (`CesiumControls.ts:13-20`, `147-230`, `540-575`). The same pattern is required for
every adapter; no adapter may introduce a second CRS definition.

### 5.2 Planar projection and the vertical/scale mismatch

For MapLibre/OpenLayers/Leaflet the adapter declares `spatialFrame.kind`:

- `web-mercator` (`EPSG:3857`): X/Y are Mercator metres; scale is true only at the equator and
  does not match a perspective camera's metric scene at latitude φ. A metre in the scene is
  `1/cos(φ)` larger in Mercator at latitude φ. The adapter must not feed scene metres directly
  into Mercator camera distances.
- `planar-crs`: a registered CRS (e.g. EPSG:25832) with its own origin/extent; MapLibre supports
  this but remains flat and has no world copies (`maplibre.org .../custom-crs`). Point-cloud
  scene coordinates can be used directly in that CRS, which is the only planar configuration
  with metric 3D alignment.
- `screen`: image-plane/identity projections are for floor plans, not georeferenced clouds;
  reject when the dataset has a CRS.

Vertical: planar engines have no terrain in the engine camera and no ellipsoidal height. The
adapter reports `metric3d: false` unless a registered metric CRS is used. Terrain heights are
consumed only through `35-TERRAIN-IMAGERY.md`.

### 5.3 Supported interaction sets

The adapter must expose one of three camera models, and the UI is built from it:

| Model | Allowed navigation | Tool camera edits | Point-cloud camera |
|---|---|---|---|
| `ecef-orbit` (Cesium) | orbit, pan, zoom, tilt, fly-to | `syncToCesium` pushes a Potree pose back | full perspective/ortho, all freedoms |
| `planar-follow` (MapLibre/OpenLayers) | pan/zoom/bearing/rotation; pitch if the engine has it | tool edits map center/zoom only; no roll/pitch from a point-cloud ray | camera position/target follow map center at a fixed pitch; orbit disabled; ortho only if the adapter has a real ortho camera |
| `planar-only` (Leaflet) | pan/zoom | no camera edits | camera is an overhead view; no perspective orbit |

Concrete rule for `planar-follow`: engine camera height is derived from map scale
(`resolution` or zoom) and the scene's vertical datum; heading comes from map bearing;
orbit radius is `height / tan(pitch)` with a fixed pitch. Tool drags update the map center, then
the adapter converts center/scale back into a `ScenePose`; there is no free look-at target.

## 6. Input ownership state machine

States: `adapter` (engine navigation), `engine` (Potree camera/tool), `tool` (an active tool
holds the lease), `suspended` (both disabled, e.g. a modal or an unmounted view).

```text
adapter --acquireInput('tool')--> tool --release--> adapter
engine  --acquireInput('adapter')--> adapter
any     --unmount/release--> previous owner (stack, not a single boolean)
```

Rules:

1. `acquireInput` is a stack with an owner tag; releasing restores the previous owner. The
   current single-boolean handoff (`CesiumControls.setToolActive`, `CesiumControls.ts:392-410`,
   and the `pointerEvents` flip in `viewer.setCesiumViewer`, `src/viewer/viewer.ts:1781-1791`)
   is the degenerate two-owner case and stays valid, but new adapters must not add a second
   boolean.
2. Acquisition while a drag is active is deferred: the adapter records the request and applies
   it at `pointerup`/`pointercancel`. Exception: an explicit `force: true` (e.g. tool cancelled
   by `Escape`) releases immediately and the engine must discard the in-flight gesture.
3. `release('mode-switch')` must restore both pointer surface and the engine's native input
   enable flag. Cesium already snapshots/restores `pointerEvents` and
   `screenSpaceCameraController.enableInputs` (`CesiumControls.ts:349-390`).
4. A tool that loses the lease gets `release` and must abort; it must not keep pointer capture.
5. `viewer.destroy()` releases every lease before releasing GL contexts
   (`src/viewer/viewer.ts:1836-1900`).

## 7. Render-on-demand and the double-loop problem

There are two independent animation sources in the current Cesium overlay: Cesium's render loop
and Potree's `WebGLRenderer.setAnimationLoop` (`src/viewer/viewer.ts:560`). The existing solution
is one-directional: the overlay creates the Viewer with `useDefaultRenderLoop: false` and drives
`update()/render()` from `scene.postRender` (`src/react/CesiumPotreeOverlay.tsx:55-90`,
`src/react/cesiumOverlayRuntime.ts:30-58`). Generalize this into the contract:

**One owner of the frame clock per view.** While an adapter is mounted, the adapter owns the
loop; the engine registers a `FrameHook` and never calls `setAnimationLoop` or starts its own
`requestAnimationFrame`.

| Adapter mode | Adapter loop | Engine hook |
|---|---|---|
| Native demand mode (Cesium `requestRenderMode`) | draws only after `requestRender`; `maximumRenderTimeChange` controls time-driven frames | hook runs inside the adapter's draw/`postRender` |
| Always-animating engine (OpenLayers, Leaflet, Google vector map) | engine's `preRender`/`postRender` or `moveend` + its own loop | hook runs from that callback |
| No public loop (an adapter without a pre/post-render event) | adapter raises its own rAF and calls the engine hook before drawing | contract violation if the engine also loops |

`requestRender(reason)` semantics:

- Coalesces reasons into a set; one frame is scheduled at most once per animation frame.
- Sources (`RenderReason`): `camera`, `input`, `tool`, `selection`, `streaming`, `animation`,
  `layer-visibility`, `resize`, `theme`. Debug builds may log the active reason set; production
  does not allocate.
- `streaming` and `animation` acquire a *continuous* lease; the adapter keeps rendering until the
  lease is released. A single `requestRender('streaming')` is not enough: point-cloud nodes
  arriving after the frame would freeze.
- A flying camera (`flyTo`) holds a continuous lease and requests frames itself.
- Adapters with a demand mode must still render when the engine says it changed: the engine
  calls `requestRender`, never touches the adapter library directly.

Cesium specifics: `requestRenderMode: true` means a frame only occurs when the scene changes or
`Scene#requestRender` is called; the docs explicitly require the explicit call after external
changes (`cesium.com/learn/cesiumjs/ref-doc/Scene.html`, `requestRenderMode`). Default
`maximumRenderTimeChange` is `0.0`. The first Cesium adapter therefore keeps
`useDefaultRenderLoop: false` and either disables demand mode or maps every engine change to
`scene.requestRender()`.

## 8. Error and degradation policy

Typed errors, no crash, no silent blank surface:

```ts
export type AdapterErrorCode =
  | 'adapter-unavailable'      // optional peer not installed / dynamic import failed
  | 'incompatible-crs'         // adapter cannot express the scene frame
  | 'capability-unsupported'   // requested layer kind or camera model
  | 'terrain-unavailable'      // source missing, layer.json invalid, datum mismatch
  | 'asset-load-failed'        // tile/imagery/3D Tiles network or decode error
  | 'token-missing'            // optional vendor token absent
  | 'context-lost'
  | 'destroyed';

export interface AdapterError {
  code: AdapterErrorCode;
  message: string;             // developer-facing, no token/URL secrets
  layerId?: string;
  recoverable: boolean;
  uiReasonKey: string;         // i18n key; UI shows a disabled control + reason
}
```

| Situation | State | UI / behavior |
|---|---|---|
| Adapter package not installed | `unavailable` | Map mode disabled with "Map adapter not installed"; point-cloud-only view still works |
| No CRS / unknown vertical datum | `incompatible-crs` | Map mode disabled; no guessed placement (`29-CONVERSION-CORRECTNESS.md §1`) |
| Terrain source missing | `terrain-unavailable`, `recoverable:true` | Flat globe/map continues; banner "Terrain unavailable" |
| Terrain datum mismatch | `terrain-unavailable` with `uiReasonKey: terrain.datumMismatch` | Terrain not applied; do not shift the cloud (`35`) |
| One imagery tile 404 | `asset-load-failed`, `layerId`, `recoverable:true` | Other layers keep rendering; no modal |
| WebGL context lost | `context-lost` | Freeze input, show "Rendering paused"; restore rebuilds only adapter resources |
| Engine destroyed mid-flight | `destroyed` / `flight-cancelled` | Promise rejects with the code; no dangling listeners |

Unknown capability ids and unknown layer kinds fail at registration, loud in dev, typed in
production. Logging never includes signed query strings.

## 9. Package boundary

Adapters are separate subpath entries of the open package (or peer-optional packages when the
dependency graph warrants it), never part of `/core`:

```text
@visoraq/potree            .  /core  /react  /css
@visoraq/potree/cesium      peer: cesium >=1.100
@visoraq/potree/maplibre    peer: maplibre-gl >=5 (6.x target)
@visoraq/potree/openlayers  peer: ol >=9 (10.x target)
@visoraq/potree/leaflet     peer: leaflet >=1.9
@visoraq/potree/google      peer: optional vendor loader; not in default dist
```

Rules:

- `src/core` contains only the adapter interfaces and the neutral layer records. Zero adapter
  imports (`ARCHITECTURE.md §6`).
- Each entry is ESM-only and side-effect-free at import time (`ARCHITECTURE.md §2.3`). The
  library is injected or dynamically imported at bootstrap/first user action, never inside a
  render loop (`ARCHITECTURE.md §6`).
- No adapter bundles its engine: `cesium`, `maplibre-gl`, `ol`, `leaflet` stay peer dependencies
  (`ARCHITECTURE.md §2.2`).
- The existing `/cesium` entry stays source-compatible: `setCesiumViewer(...)` remains a thin
  wrapper over the Cesium adapter's `mount`/`setFrameHook` so `CesiumPotreeOverlay` and the
  camera handoff tests keep working.
- Tree-shaking: importing `/maplibre` must not pull `/cesium`; shared adapter utilities
  (projection wrapper, demand-render coalescer, input lease stack) live in
  `@visoraq/potree/map-adapter` and are imported by all adapters.

## 10. Migration from the current Cesium-only handoff

1. Extract the current `CesiumControls` seam behind `MapAdapter` without changing math:
   `computeCesiumCameraFrame` and `verticalFovDegrees` stay as the Cesium adapter's pose
   conversion, not as engine API.
2. Move `setCesiumViewer`'s pointer/background side effects into `acquireInput`/`mount`; keep
   `viewer.ts` behavior identical (existing tests in `camera-cesium-completion.md` are the
   acceptance baseline).
3. Add `requestRender`/`FrameHook` and make `connectCesiumFrameLoop` the Cesium
   implementation; the engine never starts its own loop while an adapter is mounted.
4. Add MapLibre as the second adapter to prove the planar contract. No OpenLayers/Leaflet work
   before the planar camera subset is exercised in a browser fixture.
5. Only then evaluate an optional Google adapter; it cannot satisfy the self-hosted/no-paid
   invariant and stays out of the open distribution.
