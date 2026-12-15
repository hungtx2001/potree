# 31 — Geospatial Core

Status: design only. No production code, package, converter, or test is changed by this document.
Product working name: **VisoraQ**. Extends `ARCHITECTURE.md` (module boundaries), `28-DATASET-MANIFEST.md`
(data contract), `29-CONVERSION-CORRECTNESS.md` (coordinate rules) and
`research/geospatial-crs.md` (evidence log).

Geospatial Core is the shared coordinate contract for the SDK, Map Adapter, camera synchronization,
analytics and the conversion pipeline. It owns **CRS identity, vertical datum identity, coordinate
transforms, and the render frame**. It does not own conversion, terrain generation, or camera-sync
behavior (see `32-CAMERA-SYNCHRONIZATION.md`).

## 1. Decision summary

- Two dataset modes are first-class: **local Cartesian** (`crs: 'local'`, units, no georeference) and
  **georeferenced** (explicit CRS + vertical declaration).
- A dataset without a CRS is **not blocked**. It is marked `crs: 'local'`; local viewing, measurement,
  clipping, profiling and export to local formats keep working.
- "No CRS" and "a CRS we could not parse" are different states: the latter is a defect with an
  error, not a local dataset.
- Only operations that genuinely require georeferencing fail, with a typed `TransformError` naming the
  layer and the operation: geographic reprojection, globe/Cesium placement, camera synchronization,
  terrain alignment, and georeferenced analyses.
- CRS is never inferred from coordinates, filenames, bounds, or the first layer. Vertical datum is never
  inferred and never silently replaced by ellipsoidal height.
- One scene has exactly one **render frame** (render CRS + anchor). Each layer keeps its own CRS and is
  converted into that frame by an explicit, compiled transform.

## 2. Coordinate spaces in the current code

This is the complete inventory of spaces that exist today. "Scene" means the `scenePointCloud` world
graph (`src/core/Scene.ts:60`), not the CRS.

| Space | Producer | Consumer | Numeric storage | Current origin/anchor | Evidence |
|---|---|---|---|---|---|
| Point-record values | LAS int32 × header scale + offset; POC quantized uint32 × scale; EPT per-dimension scale/offset | decoder workers / node loaders | integers, source units | LAS header offset; EPT dimension offset; POC scale | `src/core/loader/LasLazLoader.ts:71-97`, `src/workers/potree/decodeBinaryPoints.ts:108-128`, `src/workers/ept/decodeEpt.ts:244-253` |
| Decoded point buffers | node decoders | GPU `BufferAttribute` | `Float32Array` | node-local, then node object position | `src/workers/potree/decodeBinaryPoints.ts:112-128`, `src/core/loader/ept/BinaryLoader.ts:78-82` |
| `PointCloudOctreeGeometry.offset` | POC loader = bounding-box min; Octree loader = bounding-box min; EPT = `(0,0,0)`; Arena4D = `-boundingBox.min` | `PointCloudOctree.position` | JS `number` (float64) | dataset-specific | `src/core/octree/PointCloudOctreeGeometry.ts:21`, `src/core/loader/POCLoader.ts:134-145`, `src/core/loader/OctreeLoader.ts:354-367`, `src/core/octree/PointCloudEptGeometry.ts:92`, `src/core/arena4d/PointCloudArena4DGeometry.ts:211-214` |
| `PointCloudOctree.position` / `PointCloudArena4D.position` | constructor copies geometry offset; Arena4D subtracts it | Three.js object matrix, bounds, picking | float64 object transform | dataset offset | `src/core/octree/PointCloudOctree.ts:154-156`, `src/core/arena4d/PointCloudArena4D.ts:120` |
| Node object frame | `toTreeNode` sets `sceneNode.position = geometryNode.boundingBox.min` | renderer | float32 GPU model matrix | node minimum | `src/core/octree/PointCloudOctree.ts:255-258` |
| Scene / world | point-cloud object matrices under `scenePointCloud`; `referenceFrame` is an identity `Object3D` | renderer, culling, tools, bounds | float64 object matrices + float32 vertices | renderer origin, not a CRS | `src/core/Scene.ts:148-171`, `src/core/Scene.ts:451-453` |
| `View.position`, `yaw`, `pitch`, `radius` | navigation controls, presets, Cesium controls | camera update, pivot, tools | float64 | scene/world | `src/core/navigation/View.ts:4-19`, `src/core/navigation/View.ts:45-50`, `src/viewer/viewer.ts:2705-2724` |
| `cameraP` / `cameraO` | scene + controls | renderer, culling, picking, NDC | float32/float64 Three.js camera matrices | scene/world | `src/core/Scene.ts:62-66`, `src/viewer/viewer.ts:2728-2730` |
| ECEF | Cesium `positionWC`, `directionWC`, `upWC` | `CesiumControls` converts to cartographic | Cesium doubles | WGS84 Earth-fixed | `src/core/navigation/CesiumControls.ts:160-205` |
| ECI | — | — | — | none | no `ECI` reference in `src/` **[VERIFIED: grep]** |
| Lon/lat/height | `computeCesiumCameraFrame`; `Exporters` WGS84 type | Cesium, GeoJSON export | degrees + metres | WGS84, height assumed ellipsoidal | `src/core/navigation/CesiumControls.ts:197-219`, `src/core/tools/Exporters.ts:27-34` |
| Projected CRS `(x,y)` + vertical | cloud metadata `projection` / EPT `srs` / COPC WKT | `Viewer.getProjection`, `MapView`, `Utils`, `Exporters`, `GeoPackageLoader` | proj4 arrays (float64) | CRS origin | `src/core/loader/POCLoader.ts:140`, `src/core/loader/OctreeLoader.ts:362`, `src/core/octree/PointCloudEptGeometry.ts:97-103` |
| Screen pixels / NDC | annotation overlay and polygon clip | DOM overlay, clip shader/picking | float64 / GL NDC | insertion camera | `src/core/tools/Annotation.ts:414-425`, `src/core/tools/PolygonClipVolume.ts:63-91`, `src/core/Scene.ts:66` |
| Profile local frame | `Profile extends Object3D`; points are scene/world | profile chart and export | float64 / sampled arrays | profile object at scene origin | `src/core/tools/Profile.ts:4-6`, `src/viewer/profile.ts:579-583` |
| Measurement local frame | `Measure extends Object3D`; points are scene/world | labels, export | float64 | measurement object at scene origin | `src/core/tools/Measure.ts:219-221`, `src/viewer/SaveProject.ts:150-156` |

Consequences already visible in code:

1. POC/Octree remove a **bounding-box minimum** from vertex coordinates, so the offset is usually large
   (hundreds of km) and unnecessary for precision.
2. EPT/COPC leave `offset = (0,0,0)` (`src/core/octree/PointCloudEptGeometry.ts:92`) while bounds remain in absolute
   CRS coordinates (`src/core/octree/PointCloudEptGeometry.ts:87-90`). Vertices are therefore decoded and rendered near absolute eastings/northings.
3. Cesium conversion returns CRS coordinates in `frame.position` (`src/core/navigation/CesiumControls.ts:204-219`) and copies
   them directly into `View.position` (`src/core/navigation/CesiumControls.ts:488`). It does not subtract `pointcloud.position`/scene anchor.
   `Viewer._resolveCesiumProjection` only replaces `toScene` with `proj4('EPSG:4326', crs)`
   (`src/viewer/viewer.ts:1820-1827`), so no dataset offset is applied in either direction. This is a
   correctness defect for any dataset with a non-zero offset.
4. `MapView` assumes one global scene projection and maps scene coordinates directly
   (`src/viewer/map.ts:613-617`, `src/viewer/map.ts:619-635`); `Viewer.getProjection()` returns only the first cloud
   (`src/viewer/viewer.ts:1547-1555`). A second layer with another CRS is never represented.

## 3. How CRS is obtained today

| Source | Path | Current behavior | Gap |
|---|---|---|---|
| Potree/POC `cloud.js` | `fMno.projection` → `pco.projection` | opaque string, no parsing at load (`src/core/loader/POCLoader.ts:140`) | no axis order, units, datum validation; no vertical |
| Potree 2 `metadata.json` | `metadata.projection` → `octree.projection` (`src/core/loader/OctreeLoader.ts:362`) | same | same |
| EPT `ept.json` | `srs.authority:horizontal`, else `srs.wkt`; validated by `proj4(srs)` (`src/core/octree/PointCloudEptGeometry.ts:148-159`, `src/core/octree/PointCloudEptGeometry.ts:50-57`) | invalid string silently becomes `projection = null` (`src/core/octree/PointCloudEptGeometry.ts:99-103`) | `srs.vertical` ignored; authority codes outside proj4's built-in set fail unless WKT exists |
| COPC | info VLR WKT → `srs` (`src/core/octree/PointCloudEptGeometry.ts:115-121`) | WKT handed to proj4 | no vertical; no explicit axis order; WKT parse failures silent |
| LAS/LAZ file VLR/GeoTIFF keys | not read | `LasLazLoader` reads only the LAS header (`src/core/loader/LasLazLoader.ts:71-97`); EPT/COPC LASzip walks VLRs only for ExtraBytes (`src/core/loader/ept/LaszipLoader.ts:118-122`) | Classic LAS sources carry no usable CRS in the viewer |
| `Viewer.setCesiumViewer` | caller-supplied `projection`; optional `sceneCRS`, `utmZone`, `datum` (`src/viewer/viewer.ts:138-149`, `src/viewer/viewer.ts:1761-1829`) | proj4 converter built once per call | options operate on raw CRS coordinates; offset ignored; `datum` is a proj4 datum name, not a realization/epoch |
| `viewer/map.ts` | `proj4.defs` hard-coded UTM/US-feet subset then one `sceneProjection` (`src/viewer/map.ts:6-24`, `src/viewer/map.ts:613-617`) | global `toMap` / `toScene` | one projection for all layers; later clouds skipped if projection already set (`src/viewer/map.ts:717-734`) |
| `LoadProject` / file drop | `proj4.defs('pointcloud', this.getProjection())` (`src/viewer/LoadProject.ts:250-255`, `src/viewer/viewer.ts:2127-2129`) | mutates a global proj4 name `pointcloud` | last cloud wins; no per-layer registry |
| GeoPackage | per-table projection reprojected to WGS84, then single `transform` to `pointcloud` (`src/core/loader/GeoPackageLoader.ts:122-138`) | one global transform | vector layer cannot use a different CRS from the point cloud |
| Exporters | caller supplies `transform` or `geographic: true` (`src/core/tools/Exporters.ts:46-59`, `src/core/tools/Exporters.ts:131-145`) | explicit and typed | caller can pass any CRS string; no validation, no vertical |

`proj4` is the only in-browser CRS engine. Installed version is **2.22.0**; the manifest requests
`^2.15.0` (`package.json:132`). proj4js ships a small built-in registry only:
`EPSG:4326`, `EPSG:4269`, `EPSG:3857`, WGS84 UTM 326xx/327xx and UPS 5041/5042
(`node_modules/proj4/lib/global.js:1-10`). `proj4.defs('EPSG:25832')` is undefined and a conversion
from an unregistered code throws (observed message is the unhelpful `undefined`). Built-in
`EPSG:4326` is explicitly lon/lat, not EPSG authority lat/lon (`node_modules/proj4/lib/global.js:2`). See the research note
for the exact commands and outputs.

## 4. Geospatial Core module

### 4.1 `CrsRegistry`

An explicit registry; no network lookup and no coordinate-based guessing.

```ts
// design-stage; not implemented
export type AxisOrder = 'authority' | 'xy';
export type LinearUnit = 'metre' | 'foot' | 'us-survey-foot';

export interface VerticalDatum {
  readonly kind: 'ellipsoidal' | 'orthometric' | 'unknown';
  readonly name?: string;                         // e.g. 'DHHN2016', 'EGM2008'
  readonly unit: LinearUnit;
  readonly geoidModel?: { name: string; version: string; grid?: string };
}

export interface CrsDefinition {
  readonly key: string;                           // 'EPSG:25832', 'urn:ogc:def:crs:EPSG::25832', 'wkt:<digest>'
  readonly authority?: string;
  readonly code?: string | number;
  readonly wkt2?: string;
  readonly proj4?: string;
  readonly axisOrder: AxisOrder;                  // explicit; never inferred at transform time
  readonly units: { linear?: LinearUnit; angular?: 'degree' | 'radian' };
  readonly datum: { name: string; realization?: string; epoch?: number };
  readonly vertical: VerticalDatum;
  readonly areaOfUse?: { west: number; south: number; east: number; north: number }; // degrees
}

export class CrsRegistry {
  register(ref: string, definition?: Partial<CrsDefinition>): CrsDefinition;
  resolve(ref: string | CrsDefinition): CrsDefinition;   // throws CrsError
  has(ref: string): boolean;
  readonly identity: string;                             // 'LOCAL' when no CRS
}
```

Rules:

- `register` accepts an EPSG code, WKT2, or a proj4 string. A code with no registered definition is a
  `CrsError('UNSUPPORTED_CRS')`; it is never approximated.
- `axisOrder` is part of the definition. `authority` means the transform API accepts authority order
  (for EPSG:4326 that is lat, lon); `xy` means easting/longitude first. The adapter normalizes once,
  at the API boundary. No transform function guesses order from values.
- `vertical` is required in the definition. `unknown` is legal and is not rewritten to ellipsoidal.
- `areaOfUse` is optional, but if present a transform checks layer bounds against it.

### 4.2 `SpatialFrame` (immutable)

```ts
export class SpatialFrame {
  readonly id: string;
  readonly crs: CrsDefinition;
  readonly anchor: readonly [number, number, number];   // CRS coordinates, float64
  readonly orientation: readonly [number, number, number, number]; // quaternion, x,y,z,w
  readonly unitScale: number;                           // scene units per CRS unit

  toScene(crs: readonly [number, number, number]): [number, number, number];
  toCrs(scene: readonly [number, number, number]): [number, number, number];
  withAnchor(anchor: readonly [number, number, number]): SpatialFrame;
  equals(other: SpatialFrame): boolean;                  // structural, no mutation
}
```

The **scene frame** is the render frame: `sceneCoords = orientation * (crsCoords - anchor) * unitScale`.
`anchor` must be inside or near the loaded data extent. `float32` vertex buffers store scene
coordinates, so the anchor is a precision decision, not a cosmetic offset. `SpatialFrame` is frozen;
re-anchoring returns a new frame and a scene rebuild, never a mutation of a frame shared by layers.

Two anchors are allowed, but only one render anchor:

- **Dataset anchor**: chosen per dataset from the manifest quantization offset or the dataset center.
  It is the origin used by the source buffers; each layer may keep its own.
- **Scene anchor**: chosen once per scene (default: the center of the first georeferenced layer's
  bounds). The composition is `sceneFromDataset = sceneFrame.toCrs ∘ datasetFrame.toScene`.
- The translation residual between the two anchors must stay small enough for float32. If a layer's
  dataset anchor is more than ~10 km from the scene anchor, the layer must be re-anchored (rebased
  into the scene frame) or pre-reprojected at decode; otherwise its vertices lose precision even
  though the 4×4 matrix is float64.

### 4.3 `CoordinateTransform`

One compiled transform per layer/render-frame pair. Created at load/registration, never per frame.

```ts
export type TransformErrorCode =
  | 'MISSING_CRS'
  | 'UNSUPPORTED_CRS'
  | 'OUTSIDE_AREA_OF_USE'
  | 'DATUM_MISMATCH'
  | 'VERTICAL_DATUM_MISMATCH'
  | 'NON_CONFORMAL'
  | 'NOT_INVERTIBLE';

export class TransformError extends Error {
  readonly code: TransformErrorCode;
  readonly layerId?: string;
  readonly operation?: string;
  readonly detail?: unknown;
}

export class CoordinateTransform {
  static create(
    from: CrsDefinition,
    to: CrsDefinition,
    options?: { allowExtrapolation?: boolean; requireConformal?: boolean }
  ): CoordinateTransform;

  readonly kind: 'identity' | 'affine' | 'non-conformal';
  readonly conformal: boolean;

  forward(x: number, y: number, z: number): [number, number, number];
  inverse(x: number, y: number, z: number): [number, number, number];
  forwardArray(xyz: Float64Array, out?: Float64Array): Float64Array; // interleaved; no allocation when out is supplied
}
```

- `create` parses/compiles proj4 once, resolves vertical datum, checks area of use, and classifies
  `kind`. A `non-conformal` result is usable only through the policies in §5.
- Vertical is part of the transform. If `from.vertical.kind !== to.vertical.kind` and no geoid
  transform is configured, `forward` throws `VERTICAL_DATUM_MISMATCH`; it never copies `z`.
- `forwardArray` is the only bulk entry point. It performs no per-point `proj4()` construction and no
  per-point object allocation.
- Missing CRS is `MISSING_CRS`, with the layer id at the caller boundary. A caller that only renders
  a local layer may catch and continue; geo operations must not.

### 4.4 Who produces and consumes what

| Producer | Frame / space | Consumer contract |
|---|---|---|
| Dataset manifest (`28`) | output CRS + vertical + quantization | `CrsRegistry.resolve`, `SpatialFrame` built once |
| Converters | output CRS, vertical, bounds | write manifest; never write a guessed CRS |
| Viewer | scene frame + per-layer frames | `Viewer.setSceneFrame`, `Viewer.getSceneFrame` |
| Layer Manager | per-layer CRS + placement | `addLayer` resolves and validates once |
| Map Adapter | render-frame CRS to map CRS | one `toMap` per render frame, not per cloud |
| Camera sync | ECEF → lon/lat → render CRS → scene frame | must call `sceneFrame.toScene`; no raw CRS view positions |
| Tools/analytics | scene coordinates | convert to CRS via `SpatialFrame.toCrs` before geo output |

## 5. Multi-CRS correctness

### 5.1 Rules for a scene holding N clouds with N CRS

| Rule | Requirement |
|---|---|
| R1 | Every layer declares `crs: CrsDefinition | 'local'`. Local layers also declare linear units. |
| R2 | A scene has exactly one render frame: one CRS and one anchor, chosen explicitly. Default: the first georeferenced layer's CRS and a data-near anchor; an empty/local-only scene uses the local frame. |
| R3 | Each layer is converted from its CRS to the render CRS by one `CoordinateTransform`, computed once. No transform runs in `updateVisibility`, render loops, or per frame. |
| R4 | A local layer may join a georeferenced scene only with an explicit `placement` (anchor + orientation + unit scale). It is flagged `crs: 'local'`; no geo operation may treat its coordinates as CRS coordinates. |
| R5 | If the layer transform is not identity/affine within tolerance, its point buffers must be pre-reprojected (converter output, or worker decode marked `reprojection: 'vertex'`). Bounds-only conversion then treating points as transformed is forbidden. |
| R6 | A georeferenced layer in a local-only scene requires an explicit scene frame. It may be displayed, but no globe/terrain/camera/geo-analysis operation is enabled until a render CRS exists. |
| R7 | Adding a layer never changes another layer's frame or silently re-anchors the scene. Re-anchoring is an explicit scene operation that returns a new frame. |
| R8 | Every refusal is a typed `TransformError` naming the layer and operation; the rest of the scene keeps rendering. |

### 5.2 What "per-layer transform" means in practice

Two mechanisms, chosen explicitly at layer registration:

| Mechanism | When | Cost | Fidelity |
|---|---|---|---|
| `placement` | same CRS, local layer with explicit placement, or CRS pair whose transform is affine over the layer extent | one 4×4 matrix per layer | exact for rigid/affine cases only |
| `reprojection: 'vertex'` | different datum/CRS, non-conformal transform, or extent too large for a single affine fit | one-time per point at decode/conversion | correct per vertex; no per-frame cost |
| `none` | layer CRS equals render CRS and no offset | zero | exact |

The default for different horizontal CRS is **vertex reprojection at conversion**. A viewer-side
vertex reprojection path may exist for small datasets, but it is a bounded decode-time operation:
the transform is compiled once per layer, applied as a batched numeric kernel, and has no per-point
`proj4()` construction. It must not be used as a substitute for converter output on large clouds.

### 5.3 Non-conformal, axis-order, units, area-of-use

- **Non-conformal**: a single affine placement cannot represent the distortion. `CoordinateTransform`
  reports `conformal: false`; `requireConformal: true` throws `NON_CONFORMAL`. Display may use a
  pre-reprojected copy; measurement, volume, area and camera sync use the reprojected coordinates only.
- **Non-reprojectable**: a CRS that proj4 cannot parse, or a required grid that is absent, is not a
  "best effort" case. The layer stays renderable only in its own frame; the geo operation throws.
- **Axis order**: authority order is explicit in `CrsDefinition.axisOrder`. A transform adapter swaps
  to `x,y` once; code never hand-swaps. Mixing `EPSG:4326` (authority lat/lon) with proj4's built-in
  lon/lat is a named test case, not an implicit convention.
- **Units**: linear units normalize to metres before `SpatialFrame`; angular units normalize to
  degrees at the same boundary. A feet dataset with `unitScale = 1` is a 3.28× error and must fail
  validation, not render approximately.
- **No registry, no epoch today**: `CesiumProjectionOptions` carries a proj4 datum name only
  (`src/viewer/viewer.ts:138-149`); no datum realization, epoch, vertical CRS, or per-layer entry
  exists. These are new fields, not a reinterpretation of existing strings.
- **Area of use**: if the layer bounds do not intersect `areaOfUse`, `forward` throws
  `OUTSIDE_AREA_OF_USE`. `allowExtrapolation: true` is an explicit, logged opt-in; it never changes
  the reported CRS.

### 5.4 Operations that require georeferencing

These fail with `TransformError` when the layer is `local`, has no vertical datum where required, or
has an unusable CRS:

| Operation | Minimum requirement |
|---|---|
| Reprojection / export to lon-lat (GeoJSON, KML) | horizontal + vertical CRS, invertible transform |
| Globe placement / Cesium attach | georeferenced layer, ellipsoidal vertical |
| Camera synchronization | render frame with CRS + ellipsoidal vertical; contract in §8 |
| Terrain alignment / quantized-mesh generation | georeferenced, ellipsoidal or explicit geoid transform |
| Georeferenced measurement/volume/area | georeferenced layer; local layers measured in local units, labeled so |

## 6. Vertical datum

`29-CONVERSION-CORRECTNESS.md` §5 establishes `h = H + N` and forbids mixing. The viewer currently
does the opposite by omission: `computeCesiumCameraFrame` assigns `out.position[2] = cartPos.height`
and `CesiumControls` passes `view.position.z` straight to `Cartesian3.fromDegrees`
(`src/core/navigation/CesiumControls.ts:209-219`, `src/core/navigation/CesiumControls.ts:577`). That is only correct when the dataset's
heights are already ellipsoidal. No `verticalDatum`, `geoidModel`, or orthometric/ellipsoidal datum
field exists in `src/`; the only vertical statement is the WGS84 ellipsoidal-height comment in
`src/core/tools/Exporters.ts:27`.

Design contract:

```ts
export interface VerticalDatum {
  kind: 'ellipsoidal' | 'orthometric' | 'unknown';
  name?: string;
  unit: LinearUnit;
  geoidModel?: { name: string; version: string; grid?: string };
}
```

Rules:

1. The manifest carries `crs.verticalDatum` and `crs.verticalUnit` (`28-DATASET-MANIFEST.md` §1). The
   viewer reads them; it does not create them.
2. `kind: 'unknown'` is allowed for local viewing, measurement and 2D map display, with a warning.
   Globe placement, camera sync, terrain alignment and 3D Tiles output refuse it.
3. `kind: 'orthometric'` requires a named geoid model and version before any ellipsoidal consumer.
   A missing grid is a hard failure, not a zero correction.
4. A vertical transform is part of `CoordinateTransform`; conversion produces ellipsoidal heights only
   when requested, and records `N`, the model and grid version (`29`, §5).
5. Converter obligations (not a redesign of conversion): preserve the source vertical CRS, record
   whether heights are ellipsoidal/orthometric/unknown, apply and record the geoid model for outputs
   that require ellipsoidal heights, and never let terrain output inherit orthometric values.

## 7. Precision budget

JavaScript `number` is float64; vertex attributes are float32. The budget is:

| Coordinate magnitude (m) | float32 spacing | Worst rounding (`0.5·ulp`) | `eps·|x|` bound used in `29` |
|---:|---:|---:|---:|
| 500 000 | 0.03125 | 0.0156 m | ~0.06 m |
| 5 000 000 | 0.5 | 0.25 m | ~0.6 m |
| 10 000 000 | 1.0 | 0.5 m | ~1.2 m |

`29-CONVERSION-CORRECTNESS.md` §2 uses the conservative relative bound; the exact ULP values above
are for anchor planning. A scene anchor near the data (extent ≤ 10 km) keeps representable positions
at millimetre scale (≤ 1 mm at the 10 km edge); a 500 km anchor does not.

Float64 is required for: CRS transforms, anchor subtraction, bounds/union, camera pose, measurement
and profile sample positions, GeoJSON/LAS export quantization, and manifest coordinates. Float32 is
acceptable only for uploaded vertex/normal/color buffers and GPU matrices. Never accumulate point
positions in float32 for CRS math.

The current EPT/COPC path violates this: `offset = (0,0,0)` (`src/core/octree/PointCloudEptGeometry.ts:92`) with
absolute bounds (`src/core/octree/PointCloudEptGeometry.ts:87-90`) means absolute eastings/northings in float32. POC/Octree subtract the
bounding-box minimum (`src/core/loader/POCLoader.ts:134-145`, `src/core/loader/OctreeLoader.ts:354-367`), which is better but not
data-centered. The new frame chooses an anchor at the dataset center or a scene-wide anchor.

## 8. Public API sketch (design stage)

```ts
// core/geospatial — exported from the open SDK
export class CrsRegistry { /* §4.1 */ }
export class SpatialFrame { /* §4.2 */ }
export class CoordinateTransform { /* §4.3 */ }
export class TransformError extends Error { /* §4.3 */ }
export interface VerticalDatum { /* §4.1 */ }

// Viewer additions
export interface ViewerGeospatial {
  setSceneFrame(frame: SpatialFrame): void;
  getSceneFrame(): SpatialFrame;
  /** Optional explicit override; default is the first georeferenced layer. */
  setSceneCrs(crs: CrsDefinition): void;
}

// Layer Manager contract
export interface LayerDescriptor {
  id: string;
  manifestUrl: string;
  crs: CrsDefinition | 'local';
  units?: LinearUnit;                 // required when crs === 'local'
  placement?: SpatialFrame;           // required to place a local layer in a georeferenced scene
  reprojection?: 'none' | 'placement' | 'vertex';
}

export interface LayerHandle {
  readonly id: string;
  readonly crs: CrsDefinition | 'local';
  readonly frame: SpatialFrame;
  readonly transformToScene: CoordinateTransform | null; // null only for identity/local placement
  readonly warnings: readonly string[];
}
```

Consumer rules:

- `Viewer` owns the scene frame and exposes it; it does not parse raw `projection` strings.
- `LayerManager.addLayer` resolves CRS, computes the transform, and rejects with `TransformError` before
  node loading when a required CRS/vertical is missing. It may accept a local layer and return warnings.
- `Viewer.setCesiumViewer` receives/uses the scene frame. The camera-sync worker (`32-...`) must implement
  `ECEF → WGS84 lon/lat → render CRS → sceneFrame.toScene` and the inverse. It may not use
  `View.position` as raw CRS coordinates.
- `MapView` uses the render frame's CRS for `toMap`/`toScene`; it no longer picks a projection from the
  first cloud.
- `Exporters` receives a `CoordinateTransform` or `SpatialFrame`, not an arbitrary proj4 string.

## 9. Invariants (must never happen)

1. No silent CRS inference from coordinates, file names, directory names, bounds, or the first layer.
2. No silent vertical-datum inference; unknown is `'unknown'`, not ellipsoidal.
3. No global mutable `proj4.defs('pointcloud', ...)` used as a per-dataset registry.
4. No proj4 construction or coordinate transform in the render loop, `updateVisibility`, node traversal
   or per-frame React state. Decode-time reprojection is a precompiled batch, never per-point setup.
5. No mutation of a shared `SpatialFrame` or `CrsDefinition`; frames are immutable values.
6. No float32 absolute georeferenced positions; no scene anchor farther than the declared tolerance.
7. No transform of bounds only, followed by treating untransformed vertices as if transformed.
8. No axis swap by hand; `axisOrder` is explicit and tested.
9. No unit or vertical mismatch hidden by a warning; the failing operation throws a typed error.
10. No layer-identifying failure without the layer id in the error.

## 10. Test strategy

| Level | Cases | Evidence |
|---|---|---|
| Unit | WGS84 ↔ EPSG:32632 known control points; round-trip ≤ 1 mm; EPSG:4326 authority lat/lon vs proj4 lon/lat; feet ↔ metres; missing vertical throws; area-of-use rejects an out-of-area point | reuse `tests/core/gis-crs-cesium.test.ts:19-42`; extend for `CrsRegistry` / `CoordinateTransform` |
| Unit | `forwardArray` equals scalar `forward` for a random sample; no allocation when `out` supplied; `TransformError.code` and `layerId` set | new test file |
| Integration | two clouds with different CRS + one `crs: 'local'` layer: scene frame fixed, each layer's transform applied, local layer renders but geo operations throw | headless Scene/LayerManager test |
| Integration | EPT zero-offset dataset and POC bbox-min dataset produce the same world position after re-anchoring within tolerance | loader + frame test |
| Property | re-anchor `SpatialFrame` does not change any world position beyond declared float32 tolerance; frames are not mutated; repeated `withAnchor` is equal for equal input | fast-check or table-driven loop |
| Precision | 500 000 m absolute coordinate with a data-near anchor: resulting error < 2 mm; without anchor: > 1 cm (documented failure mode) | numeric test |
| Vertical | orthometric input without geoid model throws `VERTICAL_DATUM_MISMATCH`; unknown vertical allows local render, refuses Cesium/terrain | API test |
| End-to-end | Cesium sync of a known pose after loading a dataset with a non-zero offset: camera lands on the expected CRS point (contract only; behavior owned by `32`) | browser test |

## 11. Open questions

Provisional engineering decisions (coordinator, 2026-12-15) — revisit only with evidence, not
by default:

1. **Viewer-side vertex reprojection budget.** Allowed only as an explicit decode-time option;
   conversion is the supported path for anything larger than a medium cloud (≤ 50 M points).
   Rationale: the approved policy is "never infer, never reproject silently"; an explicit
   decode-time transform is auditable, a per-frame one is not.
2. **Dynamic CRS / epoch.** `CrsDefinition.datum.epoch` stays a declared field with no default.
   No code or manifest field carries an epoch today; populating it without a consumer would be
   invented precision. Revisit when a tectonic-CRS customer exists.
3. **Registry source.** Bundle a small EPSG subset (4326/3857/WGS84 UTM/UPS) and require callers
   to register national CRSs by WKT/proj string. No network lookup and no new dependency in
   core; proj4js ships only a small built-in EPSG set (`research/geospatial-crs.md`).

Still genuinely open:

- Exact tolerance for the scene anchor distance (float32 error budget) per dataset size.
- Whether `CoordinateTransform.forwardArray` runs in the decode worker or the main thread for
  medium decode-time reprojections (performance decision, needs a benchmark).
