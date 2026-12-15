# Geospatial CRS Research Notes

Evidence for `31-GEOSPATIAL-CORE.md`. Design phase only. No production code, manifest, converter, or
test was changed. Date: 2026-12-15. Repo: `/home/ubuntu/dev/potree`, branch `refactor/npm-package`,
HEAD `c066786d`.

Method: source inspection of the current tree, `node_modules` versions, and small read-only Node
probes against the installed `proj4`. No GDAL/PROJ/PDAL binary is installed in this workspace; those
facts are marked **documented** or **unverified** where they are not exercised by code.

## 1. Verified facts (executed)

| Claim | Probe | Result |
|---|---|---|
| Installed proj4 version | `jq -r .version node_modules/proj4/package.json` | `2.22.0` |
| Declared dependency range | `package.json:132` | `"proj4": "^2.15.0"` |
| proj4 has no general EPSG database | `!!proj4.defs('EPSG:25832')`, `!!proj4.defs('EPSG:4979')`, `!!proj4.defs('EPSG:25832+7837')` | `false`, `false`, `false` |
| proj4 has WGS84 UTM built in | `!!proj4.defs('EPSG:32632')` | `true` |
| proj4 built-in EPSG:4326 is lon/lat | `proj4('WGS84','EPSG:32632',[9,50])` | `[500000, 5538630.702867474]` |
| Using authority lat/lon against the built-in gives wrong UTM | `proj4('EPSG:4326','EPSG:32632',[50,9])` | `[5424629.087708983, 1313328.8870760296]` (not the expected `[500000, 5538630]`) |
| Unregistered EPSG code fails | `proj4('EPSG:25832','WGS84',[500000,5400000])` | throws the string `Could not parse to valid json: EPSG:25832` (no `Error`, no `.message`) |
| proj4 axis enforcement is opt-in | `proj4('+proj=longlat +datum=WGS84 +axis=neu','EPSG:32632')` | `forward([50,9])` → wrong; `forward([50,9], true)` → `[500000, 5538630.702867474]` |
| Built-in definitions are a short list | `node_modules/proj4/lib/global.js:1-18` | 4326, 4269, 3857, WGS84 UTM 326xx/327xx, UPS 5041/5042; `WGS84` alias |
| Axis handling exists but is not automatic | `node_modules/proj4/lib/core.js:85-102`, `node_modules/proj4/lib/core.js:197-215`; `node_modules/proj4/lib/Proj.js:64`; `node_modules/proj4/lib/adjust_axis.js:1-20` | `enforceAxis` is a second argument, default absent; `json.axis = json.axis \|\| 'enu'` |
| UTM control points already in tests | `tests/core/gis-crs-cesium.test.ts:17-42` | WGS84↔EPSG:32632 at 9°/50° within 2 mm of an independent series; round-trip ≤ 1e-9° |

Not run: `npm test`, `npm run typecheck`, browser Cesium tests. This task is documentation only.

## 2. Code evidence (file:line)

### 2.1 Coordinate spaces and offsets

| Claim | Evidence |
|---|---|
| POC offset is the bounding-box minimum, not a data-centered anchor | `src/core/loader/POCLoader.ts:124-145` |
| Potree 2 `metadata.json` offset is also the bounding-box minimum | `src/core/loader/OctreeLoader.ts:354-367` |
| `PointCloudOctree` copies the geometry offset into its object position | `src/core/octree/PointCloudOctree.ts:154-156` |
| Every node's scene object is translated by `boundingBox.min` | `src/core/octree/PointCloudOctree.ts:255-258` |
| EPT/COPC offset is hard-coded to `(0,0,0)` | `src/core/octree/PointCloudEptGeometry.ts:92` |
| EPT/COPC bounds stay in absolute CRS coordinates | `src/core/octree/PointCloudEptGeometry.ts:87-90` |
| EPT point decode subtracts only the node minimum, not a dataset anchor | `src/workers/ept/decodeEpt.ts:244-253` |
| Arena4D uses `-boundingBox.min` as its offset and subtracts it in the object | `src/core/arena4d/PointCloudArena4DGeometry.ts:211-214`, `src/core/arena4d/PointCloudArena4D.ts:120` |
| POC decoder emits float32 positions | `src/workers/potree/decodeBinaryPoints.ts:112-128` |
| EPT decoder emits float32 positions | `src/workers/ept/decodeEpt.ts:244-260`; upload at `src/core/loader/ept/BinaryLoader.ts:78-82` |
| LAS header scale/offset are float64 and are not a CRS | `src/core/loader/LasLazLoader.ts:71-97` |
| `View` stores scene/world camera position + yaw/pitch/radius | `src/core/navigation/View.ts:4-50` |
| `View.position` is copied to `cameraP`/`cameraO` each frame | `src/viewer/viewer.ts:2705-2724` |
| Clip-volume markers are stored in insertion-camera NDC | `src/core/tools/PolygonClipVolume.ts:63-91` |
| Annotation screen mapping is projection × view | `src/core/tools/Annotation.ts:414-425` |
| Measurements/profiles are world-space object points | `src/core/tools/Measure.ts:219-221`, `src/core/tools/Profile.ts:4-6` |

### 2.2 CRS acquisition

| Claim | Evidence |
|---|---|
| POC reads `projection` as an opaque string | `src/core/loader/POCLoader.ts:140` |
| Potree 2 reads `projection` as an opaque string | `src/core/loader/OctreeLoader.ts:362` |
| EPT accepts authority:horizontal, then WKT; validates with proj4 | `src/core/octree/PointCloudEptGeometry.ts:148-161`, `src/core/octree/PointCloudEptGeometry.ts:50-57` |
| Invalid EPT/COPC CRS is silently replaced by `null` | `src/core/octree/PointCloudEptGeometry.ts:97-103` |
| COPC takes WKT from the COPC info | `src/core/octree/PointCloudEptGeometry.ts:115-121` |
| EPT `srs.vertical` is not read | `src/core/octree/PointCloudEptGeometry.ts:153-159` destructures only `authority`, `horizontal`, `wkt` |
| EPT/COPC LASzip VLR walk is only for ExtraBytes (LASF_Spec 4) | `src/core/loader/ept/LaszipLoader.ts:118-122` |
| Classic LAS loader does not read VLRs/GeoTIFF keys | `src/core/loader/LasLazLoader.ts:71-97`; no `VLR`/`WKT` references in that file |
| Viewer projection is the first cloud's projection | `src/viewer/viewer.ts:1547-1555` |
| Cesium override builds one proj4 transform from 4326 to a caller CRS | `src/viewer/viewer.ts:1800-1828`; options at `src/viewer/viewer.ts:138-149` |
| Map has one global scene projection | `src/viewer/map.ts:613-617`; later clouds skipped at `src/viewer/map.ts:717-734` |
| Project load/GeoPackage use the global name `pointcloud` | `src/viewer/LoadProject.ts:250-255`, `src/viewer/viewer.ts:2127-2129` |
| GeoPackage is reprojected to WGS84 then through one transform | `src/core/loader/GeoPackageLoader.ts:114-138` |
| Exports require a caller-supplied transform | `src/core/tools/Exporters.ts:46-59`, `src/core/tools/Exporters.ts:131-145` |

### 2.3 Cesium / vertical / precision defects

| Claim | Evidence |
|---|---|
| Cesium pose becomes lon/lat/height, then CRS x/y with `height` as z | `src/core/navigation/CesiumControls.ts:192-219` |
| CRS coordinates are copied directly into `View.position` | `src/core/navigation/CesiumControls.ts:484-504` |
| `syncToCesium` maps `View.position` back without removing any offset | `src/core/navigation/CesiumControls.ts:543-581` |
| `_resolveCesiumProjection` only rewrites `toScene`; it never applies the dataset offset | `src/viewer/viewer.ts:1820-1827` |
| Height is treated as ellipsoidal by Cesium `fromDegrees` | `src/core/navigation/CesiumControls.ts:577`; no vertical field in `src/` |
| No ECI handling exists | no `ECI` reference under `src/` (grep) |

The offset defect is structural, not a rounding issue: `computeCesiumCameraFrame` returns absolute CRS
eastings/northings (`src/core/navigation/CesiumControls.ts:204-219`), while POC/Octree clouds store local coordinates and
put the absolute origin in `PointCloudOctree.position` (`src/core/octree/PointCloudOctree.ts:154-156`). Any dataset
with a non-zero offset gets a camera displaced by that offset. The existing Cesium test
(`tests/core/gis-crs-cesium.test.ts:136-171`) exercises a fake projection with no offset, so it does
not catch it.

## 3. proj4/EPSG behavior that dictates the design

1. **No EPSG database.** proj4js is a projection math library, not an authority registry. Only the
   definitions in `lib/global.js` exist by default; every national CRS (EPSG:25832, 25833, 5514, …)
   must be registered from a proj string or WKT. `proj4.defs('EPSG:25832')` is `false` and converting
   throws a string (not an `Error`), so the SDK must wrap this in `CrsError`/`TransformError`.
2. **Built-in `EPSG:4326` is lon/lat.** Its title is `WGS 84 (long/lat)` (`node_modules/proj4/lib/global.js:2`). This is
   the opposite of EPSG authority order (lat/lon). Any API that accepts `EPSG:4326` must declare
   `axisOrder: 'authority' | 'xy'`; silent acceptance is how mirrored datasets happen.
3. **Axis order is opt-in.** `proj4(from, to)` returns `forward(coords, enforceAxis?)`; without the
   second argument, `+axis` is ignored (`node_modules/proj4/lib/core.js:197-215`, `node_modules/proj4/lib/core.js:85-102`). Verified with
   `+axis=neu`: without `true` the coordinate is wrong, with `true` it is correct.
4. **WKT is accepted** as a definition (`proj4.defs(name, wkt)` path in `node_modules/proj4/lib/defs.js:68-80`), which is
   why EPT/COPC WKT works. WKT does not supply a vertical CRS transform; proj4js has no geoid model.
5. **Proj4 does datum shifts only when the definition carries them** (`+towgs84`, `+nadgrids`, WKT
   `TOWGS84`/grid). It does not select an EPSG transformation by area of use and does not know epochs.
   A CRS pair can therefore be "valid" and still be the wrong transformation.
6. **Units are in the proj string/WKT.** proj4js returns coordinates in the target CRS's declared
   units: `+units=ft` produced `[1640419.95, 18171360.57]`, exactly 3.280839895× the metre result
   (probe). The SDK must normalize and declare units; proj4 does not convert the result back to metres.
7. **`Array` coordinates do not get a transformed z** unless the projection is geocentric
   (`node_modules/proj4/lib/core.js:85-102`): for normal 2D projections the input `z` is appended
   unchanged. The SDK's transform must handle vertical explicitly, never assume proj4 moved it.

Documented external facts (not executed here): PROJ 6+/GDAL 3+ use authority axis order for EPSG:4326
(lat, lon) unless `OAMS_TRADITIONAL_GIS_ORDER` is set; PROJ handles geoid grids; Cesium quantized-mesh
heights are ellipsoidal relative to WGS84. Sources: GDAL OSR tutorial
<https://gdal.org/en/release-3.11/tutorials/osr_api_tut.html>, PROJ transformations
<https://proj.org/en/stable/usage/transformation.html>, Cesium terrain/geoid discussion
<https://community.cesium.com/t/what-geoid-is-used-for-japan-regional-terrain-in-cesium/36981>.
See `research/gis-conversion.md` §4.1-§4.5 for the converter-side version of these facts.

## 4. What the evidence does and does not prove

| Item | Status |
|---|---|
| Current viewer has one global projection and no per-layer CRS | **verified by code** |
| Current viewer silently drops an unparseable EPT/COPC CRS | **verified by code** |
| Current viewer ignores EPT `srs.vertical` | **verified by code** |
| Current LAS loader ignores VLR/GeoTIFF CRS | **verified by code** (`LasLazLoader.ts` has no VLR read) |
| Current Cesium path ignores dataset offsets | **verified by code**; not reproduced in a browser test here |
| proj4js limited EPSG set, lon/lat 4326, opt-in axis order | **verified by executed probes** |
| UTM/WGS84 control points in the existing test are accurate | **verified by existing test data and probe** |
| PROJ/GDAL authority axis order and geoid behavior | **documented**, not executed in this workspace |
| Cesium runtime treats `Cartesian3.fromDegrees` height as ellipsoidal | **documented** Cesium behavior; not exercised here |
| Dynamic-CRS epoch support in any current code path | **absent**; no epoch field in `src/` or manifest v1 |

## 5. Design implications recorded in `31`

- `CrsRegistry` must be explicit and must reject unregistered EPSG codes with a typed error. It cannot
  rely on proj4's built-in set or on `proj4.defs('pointcloud', …)` global mutation.
- `axisOrder` must be a first-class field because the same string `EPSG:4326` means lon/lat in proj4js
  and lat/lon in EPSG authority order.
- Vertical datum cannot be derived from proj4js. It must come from the manifest, and an
  orthometric/ellipsoidal mismatch must fail rather than copy `z`.
- The render frame anchor must be data-near; current EPT zero offset plus absolute bounds is the
  worst-performing case, POC/Octree bbox-min is better but still not centered.
- Camera synchronization needs the offset subtraction contract; it cannot use raw CRS coordinates as
  `View.position`. This is the coordinate contract only; the behavior belongs to
  `32-CAMERA-SYNCHRONIZATION.md`.
- Map Adapter must take the render frame's CRS, not the first cloud's `projection`.

## 6. Open research questions

1. Which WKT2 features must `CrsRegistry` parse without a full CRS library? Proj4js parses WKT via
   `wkt-parser`, but it does not expose compound/vertical components. If compound CRS support is
   required, decide between a parser subset and a build-time generated registry. No new dependency is
   proposed in this document.
2. Do we need a pinned PROJ version and grid manifest for browser-side vertical transforms? proj4js
   cannot apply geoid grids today, so the current answer is converter-side only. Verify with a browser
   quantization test before promising viewer-side geoid conversion.
3. Is a dynamic-CRS epoch a launch requirement? No current dataset, manifest field, or code path
   carries an epoch; adding it later is additive if `CrsDefinition.datum` remains optional.
