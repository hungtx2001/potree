# 35 — Terrain and Imagery Layers

Status: design only. No converter or engine code in this document.
Baseline: `c066786d`. Companion: `33-MAP-ADAPTER-ARCHITECTURE.md` (adapter contract),
`25-TERRAIN-RASTER-VECTOR-CONVERSION.md` (how sources are produced),
`29-CONVERSION-CORRECTNESS.md` (CRS/datum gates and validation thresholds).

Terrain and imagery are independent layers. A dataset can change imagery without touching
terrain, change terrain without touching imagery, or have neither. They meet the point cloud
only through the vertical datum contract in `§3`.

## 1. Layer model

```text
MapView
 ├─ TerrainLayer?    at most one active terrain provider per view
 ├─ ImageryLayer[]   ordered, blended, any count
 └─ Potree canvas    point cloud (engine)
```

| Layer | Cardinality per view | State it carries | Changes that must NOT recreate the viewer |
|---|---|---|---|
| Terrain | 0 or 1 | source URL/format, horizontal CRS, vertical datum, tiling scheme, exaggeration (adapter-native only), `layer.json` bounds/availability | source swap, visibility, exaggeration reset, datum metadata refresh |
| Imagery | 0..N | source URL/template, CRS, tiling scheme, zoom range, opacity, blend/order, attribution | add/remove/reorder, opacity, source replacement, token refresh |

Rules:

1. Terrain is a singleton per view because the camera height and the cloud clamp depend on one
   surface. Attempting to add a second active terrain returns `capability-unsupported`.
2. Imagery layers stack in declaration order (first = bottom). Terrain does not participate in
   imagery ordering.
3. Each layer declares its own CRS and vertical datum. The adapter may reproject *its own*
   source into its engine's frame only where the engine supports it; it must not silently
   reproject the scene.
4. A layer has a stable `id`; source URL, token and version are a separate `sourceRevision`.
   Swapping the revision keeps layer identity and ordering.
5. Layer visibility is independent of data presence: hiding terrain does not unload it, and
   unloading imagery does not invalidate measurements.

## 2. Source types

Canonical, adapter-neutral source descriptors. The adapter translates these to engine objects.

Every descriptor carries the source-level georeference. Imagery is 2D, so its
`verticalDatum` is `unknown` unless the source is an orthorectified product whose elevation
metadata is used for reporting; terrain must always declare one.

```ts
export interface LayerSourceMeta {
  horizontalCrs: string;                       // e.g. 'EPSG:3857', 'EPSG:4326'
  verticalDatum: 'ellipsoidal' | 'orthometric' | 'unknown';
  /** Dataset/custom id when the CRS is not an EPSG code. */
  crsName?: string;
}

export type TerrainSource = LayerSourceMeta & (
  | { type: 'quantized-mesh'; url: string; requestVertexNormals?: boolean; requestWaterMask?: boolean }
  | { type: 'heightmap'; url: string }
  | { type: 'raster-dem'; url: string; encoding: 'mapbox' | 'terrarium'; tileSize?: number }
  | { type: 'custom-provider'; id: string }
);

export type ImagerySource = Partial<LayerSourceMeta> & (
  | { type: 'xyz'; url: string; scheme?: 'xyz' | 'tms'; tileSize?: number; minZoom?: number; maxZoom?: number }
  | { type: 'wms'; url: string; layers: string; version?: '1.1.1' | '1.3.0'; format?: string; transparent?: boolean }
  | { type: 'wmts'; url: string; layer: string; style?: string; matrixSet: string; format?: string }
  | { type: 'mbtiles'; url: string; servedAs: 'xyz' }
  | { type: 'pmtiles'; url: string; kind: 'raster' | 'vector' }
  | { type: 'cog'; url: string; bands?: number[]; resampling?: 'nearest' | 'bilinear' | 'cubic' }
  | { type: 'image'; url: string; coordinates: [[number, number], [number, number], [number, number], [number, number]] }
);
```

Defaults: quantized mesh and heightmap are `EPSG:4326` + `ellipsoidal`; `raster-dem` is
`EPSG:3857` + `ellipsoidal`; raster MBTiles is `EPSG:3857`; `image` corners are lng/lat.
The descriptor's vertical datum is only trusted when it comes from the manifest; a missing value
stays `unknown` and triggers `terrain.datumUnknown` (`§3.1`).

`mbtiles` and `pmtiles` descriptors are delivery formats, not engine formats. The adapter or the
host serves them through a tile server, a registered protocol, or a range-read provider; the
descriptor says which. Direct in-browser SQLite (`sql.js`) is an offline-desktop option only
(`package.json` already lists `sql.js` as an optional peer) and is not a browser default: it
would put a multi-hundred-MB archive in the main thread/worker memory.

### 2.1 Format facts that constrain the design

| Format | Nature | Native consumer | Notes |
|---|---|---|---|
| Quantized mesh + `layer.json` | Terrain tile format defined by Cesium | Cesium `CesiumTerrainProvider.fromUrl` | Heights are ellipsoidal relative to WGS84; `layer.json` declares tiling scheme, format and availability (`25` §2.2, `29` §5) |
| Heightmap | Terrain tile format | Cesium `CesiumTerrainProvider` (format in `layer.json`) | Same provider path; lower resolution than quantized mesh |
| Raster DEM (`raster-dem`) | PNG-encoded elevation tiles | MapLibre terrain | Only Mapbox Terrain RGB and Mapzen Terrarium encodings are supported (`maplibre-style-spec/sources`, `raster-dem`); exaggeration is a style value, not a datum fix |
| XYZ / TMS | Raster tiles | Cesium (`UrlTemplateImageryProvider`), MapLibre, OpenLayers, Leaflet | Cesium URL tokens include `{z}/{x}/{y}`, `{reverseY}`, projected bounds (`UrlTemplateImageryProvider` docs) |
| WMS | Server-rendered map | Cesium `WebMapServiceImageryProvider`/`UrlTemplateImageryProvider`; MapLibre via `{bbox}`; OpenLayers; Leaflet `WMSTileLayer` | Version/axis-order matters (`25` §1.2); MapLibre recommends WMS 1.1.1 with `SRS=` for x,y order |
| WMTS | Tiled OGC service | Cesium `WebMapTileServiceImageryProvider`; OpenLayers | Tile matrix set and CRS must match the view or be transformed by the server |
| MBTiles | SQLite tile store | Via an XYZ/tile server; `sql.js` only for offline | Raster MBTiles is Web Mercator (`25` §1.3) |
| PMTiles | Single-file range-read archive | Via a PMTiles protocol/provider | Raster PMTiles is not native to Cesium [UNVERIFIED]; GDAL's PMTiles driver is vector-only (`25` §1.1) |
| COG | Cloud-optimized GeoTIFF | Not a web tiling format by itself | Cesium has no native COG imagery provider [UNVERIFIED]; use it as the archive/source and derive XYZ/PMTiles tiles (`25` §1.1) |
| Single image | Georeferenced overlay | Cesium `SingleTileImageryProvider`, MapLibre image source, Leaflet `ImageOverlay` | Corners are lng/lat; not a terrain |

## 3. Alignment with point clouds

### 3.1 Vertical datum contract

Doc `31-GEOSPATIAL-CORE.md §4.1` owns the vertical type; this document consumes it and adds
only the alignment declaration:

```ts
import type { VerticalDatum } from '@visoraq/core/geospatial';

/** Per-layer alignment metadata; the datum itself is 31's VerticalDatum. */
interface TerrainAlignment {
  /** kind: 'ellipsoidal' | 'orthometric' | 'unknown' (31 §4.1). Never inferred. */
  vertical: VerticalDatum;
  horizontalCrs: string;
  /** h = H + N at the dataset origin; from the conversion manifest. */
  geoidSeparation?: number;
  /** When false, heights are not trusted for 3D alignment. */
  verified: boolean;
}
```

The manifest carries `crs.verticalDatum`, `crs.verticalUnit` and the geoid metadata
(`28-DATASET-MANIFEST.md`); the viewer never recomputes a geoid.

Rules, aligned with `29-CONVERSION-CORRECTNESS.md §1/§5`:

1. **Never mix vertical datums.** `h_ellipsoidal = H_orthometric + N`; Cesium quantized mesh
   expects ellipsoidal heights relative to WGS84 (`29` §5). A DEM in a national orthometric
   datum must be transformed by the converter, not at render time.
2. The point cloud and the terrain layer each report their `TerrainAlignment`. The adapter
   compares them *before* applying terrain.
3. `datum-unknown` (either side `unknown` or `verified:false`): render the cloud and the
   flat map, do not apply terrain clamping/draping, and expose
   `uiReasonKey: 'terrain.datumUnknown'`. The data is still viewable; 3D measurements that
   depend on the surface are disabled.
4. `datum-mismatch` (different kind, different CRS, or different geoid with a non-zero,
   unaccounted separation): do not apply terrain to the scene, do not shift the cloud to make it
   "look right", emit `terrain-unavailable` with `uiReasonKey: 'terrain.datumMismatch'` and the
   measured median delta. This is a data defect, not an adapter error.
5. A small vertical offset that is within the declared tolerance but not zero is still a
   mismatch unless both sides declare the same datum; tolerance is for validation, not for
   silently absorbing a datum error.
6. `horizontal-crs` mismatch is a separate, harder failure: the adapter cannot place the
   terrain without a reprojected source. Return `incompatible-crs`; never stretch the terrain
   to the cloud bounds.

### 3.2 Runtime alignment check

At terrain activation, with at least the cloud/terrain overlap:

| Check | Method | Pass condition |
|---|---|---|
| Datum metadata | compare `TerrainAlignment` | identical `kind` + `name` (+ geoid, or same separation) |
| Surface sample | sample terrain at ≥ 5 cloud XY points with known heights | median `abs(Δh)` ≤ `max(0.02 m, one elevation quant step)` (`29` §3 "Terrain alignment") |
| Extent | terrain `layer.json` bounds cover the cloud bounding box | coverage ≥ 95%; elsewhere terrain unavailable |
| Orientation | compare terrain normal vs cloud up at sample points | within 5° for a near-horizontal site; warn only |

Failure of the sample check produces a warning + diagnostics, not an automatic vertical
translation. If the product later supports a user-declared vertical offset, it must be an
explicit, persisted manifest override, never inferred.

### 3.3 Clamping and draping

- Clamping/draping is a per-scene behavior, disabled whenever the alignment state is not
  `aligned`.
- The point cloud is never re-levelled to the terrain. The cloud's own heights come from the
  dataset; terrain is an independent surface.
- Camera height for a `planar-follow` adapter may use terrain height at the map center; for
  `ecef-orbit` the camera is independent of terrain and only the ground clearance changes.

## 4. Adapter capability mapping

| Capability | Cesium | MapLibre | OpenLayers | Leaflet | Google |
|---|---|---|---|---|---|
| Quantized-mesh terrain | yes (`CesiumTerrainProvider.fromUrl`) | no | no | no | vendor only |
| Heightmap terrain | yes | no | no | no | no |
| Raster DEM terrain | no | yes (`raster-dem`, 2 encodings) | no (hillshade only) | no | vendor |
| Terrain exaggeration | no native (convert heights) | yes (`terrain.exaggeration`) | n/a | n/a | vendor |
| XYZ raster imagery | yes | yes | yes | yes | vendor |
| WMS imagery | yes (provider or URL template) | yes via `{bbox}`/WMS template | yes | yes (`WMSTileLayer`) | vendor |
| WMTS imagery | yes | yes (template/tile matrix) | yes | plugin | vendor |
| MBTiles | via tile server | via tile server | via tile server | via tile server | no |
| PMTiles | via provider/protocol [UNVERIFIED] | via registered protocol | via source plugin [UNVERIFIED] | via plugin [UNVERIFIED] | no |
| COG directly | no [UNVERIFIED] | no [UNVERIFIED] | no [UNVERIFIED] | no | no |
| Vector tiles | no native (3D Tiles is different) | yes (`vector`) | yes | plugin | vendor |
| 3D Tiles | yes | no | no (`ol-cesium` bridge) | no | vendor 3D Tiles only |

Fallback rules:

- Terrain unsupported → render the flat globe/map and say so; never fake terrain with a
  displaced cloud.
- Raster DEM unavailable at a zoom level → keep the last coarser tile visible until the engine
  evicts it; do not pop to flat.
- Imagery source failure → keep lower layers visible; one failed tile is not a layer failure.
- No native vector tiles but 3D Tiles/GeoJSON available → use the supported path; do not
  silently convert at runtime.

## 5. No paid-service dependency

Self-hosted is the default and the only supported default path:

- **Terrain**: a static directory with `layer.json` and quantized-mesh tiles, produced by the
  owned tiler (`25` §2.2: `quantized-mesh-encoder`, not CTB). `CesiumTerrainProvider.fromUrl`
  reads it; no token (`CesiumTerrainProvider` docs distinguish `fromUrl` from
  `fromIonAssetId`).
- **Imagery**: customer-hosted XYZ/WMS/WMTS, open basemaps (OSM/OpenTopoMap/etc.) where the
  provider's terms allow, or customer COG → XYZ pipelines.
- **Cesium ion is optional**, never required: no default token, no bundled token, no code path
  that calls `fromIonAssetId` unless the host explicitly configures an ion asset. The same rule
  applies to Google (excluded from default distribution) and any vendor terrain.
- If a token is absent for an explicitly configured vendor layer, fail the layer with
  `token-missing`; do not fall back to a vendor key owned by us.

## 6. Assets, CORS, tokens and caching

| Concern | Rule |
|---|---|
| CORS | Every tile/terrain/3D Tiles origin must send `Access-Control-Allow-Origin` for the app origin. Cesium/MapLibre use fetch/XHR and are subject to CORS; a same-origin reverse proxy is the fallback for legacy servers. |
| Auth | Prefer short-lived signed URLs or a same-origin proxy. `transformRequest`/`Resource` headers carry the credential; credentials are never put in a style document, DOM attribute, error message or log. |
| Token storage | Host-owned (`env`/secret manager), injected at mount. No token in `docs/`, examples, fixtures or `package.json`. |
| Cache headers | `Cache-Control: public, max-age=…` plus `ETag` for immutable tiles; `layer.json` and `tileset.json` must be revalidated, tiles may be immutable. |
| Adapter tile cache | Per-source LRU with byte budget; key = `(sourceRevision, crs, verticalDatum, z/x/y)`. A datum or revision change invalidates the cache. Cache is not shared across views unless the GPU resource is shareable (see `36`). |
| Disposal | `LayerHandle.dispose()` removes the engine layer/source, aborts in-flight requests, and releases textures; Cesium imagery removal must destroy the layer (`imageryLayers.remove(layer, true)`), MapLibre `removeLayer` + `removeSource`, OL `layer.dispose()`, Leaflet `map.removeLayer`. 3D Tiles `tileset.destroy()`. |
| Object URLs | Blob URLs for generated/decoded images are revoked on layer dispose; no global registry leak. |
| Attribution | Adapter-owned credits/attribution must remain visible; removing a layer removes its credit only. |

Cache correctness rules:

1. Never cache a terrain tile across vertical datums or horizontal CRS.
2. Never serve a 200-cached tile for a 404/discard decision; missing tiles are distinct from
   transparent tiles (`25` §1.2 nodata note).
3. A source revision change is a new cache namespace; do not mutate tiles in place.
4. Offline/prefetch is a host feature; the SDK exposes source descriptors so the host can warm
   the same URLs, but the SDK does not ship a tile downloader.

## 7. Test strategy

Tests are browser fixtures (Playwright) plus small unit tests for the descriptor/validation
logic; no converter is invoked.

| Test | Fixture | Assertion |
|---|---|---|
| Terrain/cloud alignment | Cloud with known points above a synthetic quantized-mesh plane (or a real fixture with surveyed control heights) | sampled terrain heights match cloud/base within `max(2 cm, one quant step)`; cloud is not moved; camera center preserved |
| Datum mismatch | Manifest `DHHN2016` (orthometric) + quantized mesh authored as ellipsoidal | terrain not applied; `terrain-unavailable` with `terrain.datumMismatch`; no crash; cloud heights unchanged; diagnostic carries median delta |
| Datum unknown | Manifest `verticalDatum: 'unknown'` | flat view renders; alignment marked unverified; clamp/measurement dependent on terrain disabled |
| Source swap, no recreate | Same `Viewer`/`MapView`, replace imagery URL/token | viewer instance unchanged, camera unchanged, old source disposed, exactly one visible base layer, frame renders |
| Terrain swap, no recreate | Flat → quantized mesh → flat | exactly one terrain active at each step; imagery order retained; camera stays at the same geographic center (height may change) |
| Missing tile / CORS | One tile 404 and one cross-origin failure | no unhandled rejection; layer error event; other layers render |
| Disposal | Add/remove 50 layers, destroy view | no GPU texture growth after GC, no timers/requestAnimationFrame left, no DOM nodes |
| PMTiles/vector | Registered PMTiles protocol or plugin available | raster/vector tiles render in the CRS declared; unsupported adapter returns typed error |

Acceptance uses the existing `29` gate thresholds and the camera/inspect fixtures from
`docs/functional-audit/agents/camera-cesium-completion.md` where they overlap (height/pivot
checks), so a terrain change cannot silently regress the Cesium handoff.

## 8. Open items

- Exact COG direct-read path per adapter (a range-read GeoTIFF provider in Cesium/MapLibre) is
  unverified; until then COG is a source archive, not a runtime layer.
- PMTiles native support differs per engine and needs a pinned plugin/provider decision.
- Geoid grids must be pinned in the conversion pipeline; the viewer only consumes the declared
  vertical metadata and never performs a geoid transform at runtime.
