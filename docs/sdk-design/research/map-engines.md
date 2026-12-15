# Map Engine Research — API Evidence Notes

Purpose: evidence behind `33-MAP-ADAPTER-ARCHITECTURE.md`, `35-TERRAIN-IMAGERY.md` and
`36-MULTI-VIEW.md`. This file records what was actually read, where, and what remains an
assumption. Read 2026-12-15.

## 0. Verification levels

| Level | Meaning |
|---|---|
| **[V-DOC]** | Read in the vendor's current API reference/documentation on the date above. |
| **[V-REPO]** | Read in this repository's source at `c066786d`. |
| **[V-REG]** | Version/license read from the npm registry metadata for the `latest` tag. |
| **[UNVERIFIED]** | Assumption or general knowledge; not verified here. |

Workspace check (before any claim of runtime verification):

```sh
ls node_modules | grep -iE '^(cesium|ol|openlayers|maplibre|leaflet)$'   # no output
grep -nE '"node_modules/(cesium|ol|maplibre-gl|leaflet)' package-lock.json  # no output
```

No map engine is installed in the workspace, and none appears in the lockfile. Nothing in this
document was executed against a real engine. Cesium was exercised only through the separate
camera fixture described in `docs/functional-audit/agents/camera-cesium-completion.md`, which
loads Cesium 1.127 from `/tmp`, not from `node_modules`.

## 1. Versions and licenses

`curl https://registry.npmjs.org/<pkg>/latest` on 2026-12-15:

| Package | `latest` | License | Project peer/current use |
|---|---|---|---|
| `cesium` | 1.148.1 | Apache-2.0 | peer `>=1.100.0` (`package.json`); N09 fixture used 1.127.0 |
| `maplibre-gl` | 6.22.0 | BSD-3-Clause | not a dependency yet |
| `ol` | 10.11.0 | BSD-2-Clause | not a dependency; legacy viewer uses a global `ol` |
| `leaflet` | 1.9.4 | BSD-2-Clause | not a dependency |
| `@googlemaps/js-api-loader` | 2.1.3 | Apache-2.0 | loader only; the Maps service is commercial |

Docs versions observed: Cesium reference pages carry `1.148.1` source links
(`cesium.com/learn/cesiumjs/ref-doc/*`); OpenLayers API states "v10.11.0"; Leaflet reference
defaults to the 2.0.0-beta.6 prerelease with 1.9.4 stable linked; MapLibre docs source links
point at commits such as `cd5c6d5...` (no release number in the URL).

## 2. CesiumJS

### 2.1 Facts used

| Claim | Evidence | Level |
|---|---|---|
| Camera is ECEF/WGS84: `positionWC`, `directionWC`, `upWC`, `heading`, `pitch`, `roll`, `viewMatrix`, `inverseViewMatrix` | `https://cesium.com/learn/cesiumjs/ref-doc/Camera.html` (1.148.1) | V-DOC |
| Frustum can be `PerspectiveFrustum`, `PerspectiveOffCenterFrustum`, `OrthographicFrustum`, `OrthographicOffCenterFrustum` | same Camera page, `frustum` member | V-DOC |
| `camera.flyTo({destination, orientation, duration, complete, cancel, ...})`, `cancelFlight()`, `completeFlight()` | same Camera page, methods | V-DOC |
| `requestRenderMode` defaults `false`; when true, frames occur only when needed and `Scene#requestRender` is required after external changes; `maximumRenderTimeChange` defaults `0.0` | `https://cesium.com/learn/cesiumjs/ref-doc/Scene.html` | V-DOC |
| `scene.postRender`/`preRender` exist as events (used by the existing overlay) | `src/react/cesiumOverlayRuntime.ts:13-43`; overlay subscribes postRender | V-REPO |
| `CesiumTerrainProvider` reads quantized-mesh or heightmap, via `fromUrl` or `fromIonAssetId`; `fromUrl` does not require an ion asset id | `https://cesium.com/learn/cesiumjs/ref-doc/CesiumTerrainProvider.html` | V-DOC |
| `layer.json` errors are explicit: missing/unknown format, unsupported quantized-mesh version, missing `tiles` | same page, `fromUrl`/`fromIonAssetId` throws | V-DOC |
| `UrlTemplateImageryProvider` supports `{z}/{x}/{y}/{reverseY}/{s}` and projected bounds tokens, WMS URL templates, TMS/geographic tiling schemes | `https://cesium.com/learn/cesiumjs/ref-doc/UrlTemplateImageryProvider.html` | V-DOC |
| Other imagery providers exist: `WebMapServiceImageryProvider`, `WebMapTileServiceImageryProvider`, `ArcGisMapServerImageryProvider`, `OpenStreetMapImageryProvider`, `SingleTileImageryProvider`, `TileMapServiceImageryProvider` | same page, "See" list | V-DOC |
| Scene has `imageryLayers`, `globe`, `camera`, `canvas`, `ellipsoid` | `Scene.html` members | V-DOC |
| Screen-space camera input can be disabled with `scene.screenSpaceCameraController.enableInputs` | `Scene.html` example and `CesiumControls.ts:101-106` | V-DOC + V-REPO |
| The repo's adapter uses only injected viewer objects, never `window.Cesium`; ECEF → cartographic → injected `projection.toScene` | `src/core/navigation/CesiumControls.ts:1-20`, `147-230` | V-REPO |
| Cesium is not installed in this workspace; the browser fixture provisions 1.127 under `/tmp` and routes `/cesium/**` | `camera-cesium-completion.md`, "N09 Cesium handoff" | V-REPO |

### 2.2 Limits / unverified

- 3D Tiles loading is a Cesium feature; no test in this repo exercises 3D Tiles. **[UNVERIFIED]**
- Vector-tile (MVT) rendering is not a core Cesium imagery provider in the documented list;
  treating it as unsupported is consistent with that list. **[UNVERIFIED]**
- Native PMTiles/COG imagery providers are not in the reference. **[UNVERIFIED]**
- `requestRenderMode` interaction with point-cloud streaming has not been measured. **[UNVERIFIED]**

## 3. MapLibre GL JS

### 3.1 Facts used

| Claim | Evidence | Level |
|---|---|---|
| Custom layers render into the map's GL context with the map's camera; `render(gl, options)` receives `modelViewProjectionMatrix`, `projectionMatrix`, `fov` (vertical, radians), `nearZ`, `farZ`, `defaultProjectionData`, `shaderData` | `https://maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/`; `.../type-aliases/CustomRenderMethod/`; `.../type-aliases/CustomRenderMethodInput/` | V-DOC |
| `renderingMode` is `"2d"` or `"3d"`; `"3d"` shares the depth buffer; optional `prerender`, `renderToTerrainTile` (experimental) | CustomLayerInterface page | V-DOC |
| 3D content must provide metre/Mercator coordinates; `defaultProjectionData.mainMatrix` is sufficient for simple Mercator-only layers; custom CRS changes coordinates to the CRS world square | CustomRenderMethodInput, `defaultProjectionData` doc | V-DOC |
| Renders Web Mercator by default; `addProjection` registers a planar CRS; map is always flat with a registered CRS; no world copies; no globe transition; one CRS per map | `https://maplibre.org/maplibre-gl-js/docs/guides/custom-crs` | V-DOC |
| Built-in projections named `mercator`, `globe`, `vertical-perspective`, `identity`; `globe` is a projection type | same custom-CRS page (reserved names) and style-spec `projection` | V-DOC |
| Terrain is `raster-dem` only, supporting Mapbox Terrain RGB and Mapzen Terrarium; terrain config is `{source, exaggeration}`; GL JS support 2.2.0 | `https://maplibre.org/maplibre-style-spec/sources/` (`raster-dem`), `https://maplibre.org/maplibre-style-spec/terrain/` | V-DOC |
| Raster/vector sources use `{z}/{x}/{y}`, `{bbox-epsg-3857}`, `{bbox}`; WMS supported as a raster URL template | style-spec sources page | V-DOC |
| A custom layer can trigger redraw with `map.triggerRepaint()` | CustomLayerInterface page | V-DOC |
| Custom layers may be used with three.js examples; camera/units are Mercator world units | `https://maplibre.org/maplibre-gl-js/docs/examples/add-a-3d-model-using-threejs` | V-DOC |

### 3.2 Limits / unverified

- Exact MapLibre release that introduced globe projection: docs mention `globe`, but the intro
  version is not stated on the pages read. **[UNVERIFIED]**
- `getFreeCameraOptions`/`setFreeCameraOptions` exist in MapLibre but the doc URL tried
  (`.../classes/FreeCameraOptions/`) 404'd; only community issue references were found. Do not
  rely on it until the pinned version's API is read. **[UNVERIFIED]**
- Terrain height is not exposed as a synchronous sample API on the documented custom-layer
  path; `renderTerrainHeightMap` is experimental. Sampling for alignment tests needs a
  different path (raycast/DEM read). **[UNVERIFIED]**
- MapLibre does not consume quantized mesh or 3D Tiles. **[UNVERIFIED]** (no such source type in the
  style spec read).

## 4. OpenLayers

### 4.1 Facts used

| Claim | Evidence | Level |
|---|---|---|
| "A View object represents a simple 2D view of the map"; state is `center`, `resolution`, `rotation`; zoom is derived from resolution | `https://openlayers.org/en/latest/apidoc/module-ol_View-View.html` (v10.11.0) | V-DOC |
| Default projection is Web Mercator `EPSG:3857`; `projection` is configurable per View; `resolution` is projection units per pixel | same View page | V-DOC |
| `view.animate({center, zoom, resolution, rotation, duration, easing}, callback)`; animations are cancelled by user interaction or direct setters | same View page | V-DOC |
| No pitch/tilt/camera ray in `View`; 3D requires the `ol-cesium` bridge | absence on View page + project knowledge | V-DOC / **[UNVERIFIED]** for the bridge |
| Legacy viewer uses the global `ol` namespace (`new ol.Map`, `new ol.View`, `ol.layer.Tile`, `ol.source.OSM`, `ol.interaction.Select`, `ol.interaction.DragBox`) with `declare const ol: any` | `src/viewer/map.ts:31`, `:266-316`, `:381-382` | V-REPO |
| Legacy map projection is `EPSG:3857`, service type `WMTS`, OSM base layer | `src/viewer/map.ts:60-61`, `:277`, `:287` | V-REPO |
| No `ol` import means the code is not module-resolved and no version is pinned by the repo | `src/viewer/map.ts` (only `import * as THREE`, `import proj4`) | V-REPO |

### 4.2 Limits / unverified

- OpenLayers has no terrain surface; raster hillshade is not terrain geometry. **[UNVERIFIED]**
- `ol-cesium` version/compatibility with OL 10 is not verified. **[UNVERIFIED]**
- MVT/PMTiles support depends on source classes/plugins; not verified at 10.11.0 in this
  workspace. **[UNVERIFIED]**

## 5. Leaflet

### 5.1 Facts used

| Claim | Evidence | Level |
|---|---|---|
| Map state is `center` + `zoom` + `crs`; default `CRS.EPSG3857`; `CRS.Simple` is a planar pixel-like CRS | `https://leafletjs.com/reference.html` (1.9.4 stable / 2.0 beta page) | V-DOC |
| Panes and CSS transforms handle pan/zoom; no camera orientation or pitch in the API | reference sections Map/Layer/CRS; no tilt/bearing camera object | V-DOC |
| Raster layers: `TileLayer` (XYZ), `WMSTileLayer`, `ImageOverlay`, `VideoOverlay`, `SVGOverlay` | reference layer list | V-DOC |
| Vector layers: SVG/Canvas renderer, GeoJSON, paths | reference layer list | V-DOC |
| No 3D renderer or terrain in core; 3D is plugin territory | absence from reference + ecosystem knowledge | V-DOC / **[UNVERIFIED]** |
| Version: docs default to 2.0.0-beta.6, stable 1.9.4 | reference page header | V-DOC |

### 5.2 Limits / unverified

- Leaflet 2.0 is a prerelease; adapter should target 1.9.4 until 2.0 ships. **[UNVERIFIED]**
- `rotation`/bearing requires a plugin; not part of the core API read. **[UNVERIFIED]**
- No terrain, 3D Tiles, vector tiles (plugins only). **[UNVERIFIED]**

## 6. Google Maps JavaScript API

| Claim | Evidence | Level |
|---|---|---|
| `WebGLOverlayView` gives access to the basemap's GL context; hooks `onAdd`, `onContextRestored`, `onDraw({gl, transformer})`, `onContextLost`, `onStateUpdate`, `onRemove`; `transformer.fromLatLngAltitude(...)` returns a matrix for a three.js camera | `https://developers.google.com/maps/documentation/javascript/webgl/webgl-overlay-view` | V-DOC |
| Requires a map ID with the vector map enabled; recommends tilt/rotation in the map ID | same page, Requirements | V-DOC |
| Overlay must reset GL state (`renderer.resetState()`), else map and overlay can fail | same page | V-DOC |
| Separate 3D Maps API: `Map3DElement` with `center`, `range`, `tilt`, `heading`, `mode`, camera controls | `https://developers.google.com/maps/documentation/javascript/3d/map-controls` | V-DOC |
| Map Tiles API is billed per request/SKU; billing must be enabled | `https://developers.google.com/maps/documentation/tile/usage-and-billing` | V-DOC |
| Use is governed by Google Maps Platform Terms | `https://cloud.google.com/maps-platform/terms` | V-DOC (link only, terms not analyzed) |

Consequences: Google cannot be the default adapter under the "no paid service, self-hosted data"
decision (`ARCHITECTURE.md §2`, `REPOSITORY-STRATEGY.md §1`). It may be an optional adapter for
customers who already have a Google contract; terrain cannot be self-hosted.

## 7. Cross-engine capability matrix (evidence-backed)

`Y` = documented support; `N` = documented absence / not in the API read; `?` = assumption.

| Capability | Cesium | MapLibre | OpenLayers | Leaflet | Google |
|---|---|---|---|---|---|
| 3D globe | Y | Y (`globe` projection) | N (bridge only) | N | Y (3D Maps, vendor) |
| Perspective camera | Y | Y (map camera: pitch/bearing/zoom) | N | N | Y (tilt/heading, vendor) |
| Orthographic camera | Y (frustum) | N documented | N | N | ? |
| Free look-at/orbit around a scene point | Y | N (map camera; custom-layer camera only) | N | N | N |
| Terrain | Y (quantized mesh/heightmap) | Y (raster-dem, 2 encodings) | N | N | vendor |
| Imagery XYZ/WMS/WMTS | Y | Y | Y | Y | vendor |
| Raster/vector tiles | raster Y, vector N | Y | Y | raster Y, vector via plugin | vendor |
| 3D Tiles | Y | N | bridge only | N | vendor |
| Custom GL layer | Y (primitives; not a map overlay API) | Y (`CustomLayerInterface`) | N (WebGL renderer is for 2D layers) | N | Y (`WebGLOverlayView`) |
| Explicit demand render | Y (`requestRenderMode`) | Y (`triggerRepaint`; single-frame control is host-driven) | Y (`map.render()`/`renderSync` exist; not read in detail) | Y (invalidate/redraw; not read in detail) | Y (`requestRedraw` in overlay docs) |
| Input can be disabled per instance | Y (SSC `enableInputs`) | Y (`dragPan`/`scrollZoom` handlers) [?] | Y (interactions removable) [?] | Y (handlers disable) [?] | Y (gesture handling options) [?] |
| Flat/planar custom CRS | N (custom ellipsoid only) | Y (`addProjection`, flat) | Y (View projection) | Y (`CRS`) | N |

`?` rows are not used as positive claims in the design docs.

## 8. Repository evidence

| Observation | Evidence |
|---|---|
| Cesium peer is optional and unbundled | `package.json` peers: `"cesium": ">=1.100.0"` |
| Cesium library is injected, no global fallback | `src/core/navigation/CesiumControls.ts:1-20, 70-95` |
| Projection is injectable (`toMap`/`toScene`) and `proj4` resolves optional CRS overrides | `CesiumControls.ts:75-89`; `src/viewer/viewer.ts:1761-1820` |
| Potree canvas is made transparent to pointer events and Cesium SSC is toggled for tools | `src/viewer/viewer.ts:1781-1791`; `CesiumControls.ts:391-410` |
| Frame loop is driven from Cesium `postRender` when available, else rAF | `src/react/cesiumOverlayRuntime.ts:30-58` |
| Legacy map is OpenLayers-global, EPSG:3857, OSM/WMTS | `src/viewer/map.ts:31, 60-61, 266-316` |
| No `cesium`, `ol`, `maplibre-gl`, `leaflet` in `node_modules` or `package-lock.json` | workspace grep, 2026-12-15 |

## 9. Assumptions not to promote

- MapLibre `FreeCameraOptions` API shape and version.
- MapLibre terrain sampling API for alignment tests.
- PMTiles/COG native support in Cesium, MapLibre, OpenLayers.
- Google 3D Tiles / self-hosted data policy.
- Any performance number for a second/third view.
- Any exact Cesium–MapLibre camera equivalence; the map camera is not a free 3D camera.

Each of these must become a pinned-version doc read or a runnable fixture before it moves into a
contract.
