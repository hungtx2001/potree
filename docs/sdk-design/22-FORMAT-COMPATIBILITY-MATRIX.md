# 22 — Format Compatibility Matrix

Legend:
- **R** = read supported natively by the VisoraQ viewer/SDK.
- **R◐** = read through the conversion pipeline or a peer library, not the SDK core.
- **W◐** = write through a converter adapter (PDAL/GDAL/CTB/tool).
- **✗** = not supported.
- Streaming: `yes` = LOD/range/section access without full download; `partial` = random access
  within file but not spatial streaming; `no`.
- CRS column: whether the format carries a usable CRS; "sidecar" means external metadata/file.
- Precision: `scaled int` = LAS-style scale/offset; `float`; `double`; `text`.

This matrix is a design target. Rows marked ◐ are not implemented; they describe the intended
adapter. No cell claims lossless conversion unless the target can represent the source.

## 1. Point cloud

| Format | R | W | Streaming | Random access | Compression | CRS | Attributes | Precision | Browser | Backend | License / note |
|---|---|---|---|---|---|---|---|---|---|---|---|
| LAS 1.0–1.4 | R (1.0–1.2 decode; 1.4 via pipeline) | W◐ | partial | by point index | none | GeoTIFF keys/WKT (1.4) | GPS time, RGB, intensity, class, returns, normals, extra bytes | scaled int | viewer decode | PDAL | public format; PDAL BSD-3 |
| LAZ | R◐ (worker) | W◐ | partial | partial | LASzip | as LAS | as LAS | scaled int | worker decode | PDAL/LASzip/laz-perf | LASzip Apache-2.0, laz-perf Apache-2.0 |
| E57 | R◐ (pipeline) | W◐ (to LAS/LAZ) | no | no | none/compressed images | optional | scans, images, intensity, RGB, normals, spherical/Cartesian | double/float | no | PDAL + libE57Format | libE57Format BSL-1.0; E57 writer not assumed → export LAS/LAZ |
| PLY | R◐ (pipeline) | W◐ (to LAS/LAZ) | no | no | none | none | arbitrary vertex properties | float/double | no | PDAL/Open3D | simple, no CRS semantics |
| XYZ | R◐ (pipeline) | W◐ (to LAS/LAZ) | no | no | none | sidecar only | x/y/z (+ optional RGB/intensity) | text | no | PDAL/GDAL | lossy text; never auto-assign CRS |
| PTS | R◐ (pipeline) | W◐ (to LAS/LAZ) | no | no | none | none | x/y/z/intensity/RGB variants | text | no | PDAL | header count; vendor variants |
| PCD | R◐ (pipeline) | W◐ (to LAS/LAZ) | no | no | binary/ascii | none | arbitrary fields | float | no | PDAL/PCL | PCL ecosystem |
| COPC | R | W◐ | yes (LAZ chunks + hierarchy) | yes | LAZ | yes | LAS attributes | scaled int | yes | PDAL/Entwine | best default for large LAS |
| EPT | R | W◐ | yes (hierarchy) | yes | binary/zstd/laz | yes (`ept.json`) | flexible schema | scaled int/float | yes | Entwine | Entwine LGPL-2.1; PDAL/Untwine EPT write unconfirmed |
| Potree 1.x (`cloud.js`) | R | W◐ | yes (octree) | hierarchy | gzip/brotli | optional | Potree attributes | scaled int | yes | PotreeConverter | PotreeConverter BSD-2 |
| Potree 2.0 (`metadata.json`) | R | W◐ | yes | hierarchy | per node | optional/metadata | same | scaled int | yes | PotreeConverter 2.1.5 | Apache-2.0 LASzip statically linked → notices |
| 3D Tiles point cloud (pnts) | ✗ (viewer) / R◐ via Cesium | W◐ | yes | tile hierarchy | Draco/quantization | ECEF tileset/region | POSITION/RGB/NORMAL/BATCH_ID only; GPS time/intensity/class usually dropped | quantized | CesiumJS only | py3dtiles/3d-tiles-tools | Apache-2.0 tooling; georeferencing required |

## 2. Raster / imagery

| Format | R | W | Streaming | Random access | Compression | CRS | Bands/nodata | Browser | Backend | License / note |
|---|---|---|---|---|---|---|---|---|---|---|
| TIFF / GeoTIFF | R◐ | W◐ | partial | yes | LZW/DEFLATE/ZSTD/JPEG | yes (GeoTIFF tags) | bands, nodata, colormap | via tiles only | GDAL | GDAL MIT/X |
| COG | R◐ (range over HTTP) | W◐ | yes | yes | DEFLATE/ZSTD/JPEG | yes | preserved | via tiles | GDAL | layout, not a new codec |
| JPEG2000 | ✗ | W◐ | partial | yes | JP2 | yes | bands | decode via canvas? | GDAL/OpenJPEG | OpenJPEG BSD-2; ECW/MrSID proprietary |
| PNG / JPEG | ✗ | W◐ | no | no | PNG/JPEG | sidecar only | RGB/RGBA | native | GDAL | no georeferencing |
| MBTiles | ✗ | W◐ | yes | SQLite index | tile codec | via tileset metadata (usually WebMercator) | raster or vector | via tiles | GDAL/tile tools | spec; SQLite |
| PMTiles | ✗ | W◐ | yes (range) | yes | tile codec | tile metadata | raster or vector | via tiles | pmtiles tools | reference impl BSD-3; spec CC0 |
| MVT | ✗ | W◐ | yes | tile index | protobuf | tile matrix (WebMercator) | vector only | via tiles | tippecanoe/GDAL | tippecanoe BSD-2 |

## 3. Vector

| Format | R | W | Streaming | Random access | CRS | Attributes | Browser | Backend | License / note |
|---|---|---|---|---|---|---|---|---|---|
| GeoJSON | R◐ (loader) | W◐ | no | no | RFC 7946 = WGS84 only | full JSON properties | yes | GDAL/OGR | reprojection is lossy metadata-wise |
| Shapefile | R (loader) | W◐ | no | no | `.prj` | DBF limits (10-char names, 2 GB, no null) | via loader | GDAL/OGR | field/name truncation is a loss |
| GeoPackage | R (loader) | W◐ | partial | SQLite | yes | rich, multiple layers | via loader | GDAL/OGR | best vector container |
| KML / KMZ | ✗ | R◐ | no | no | WGS84 | styles + descriptions | no | GDAL/OGR | KMZ is a zip; safe extraction required |
| DXF | ✗ | R◐ | no | no | none (units header) | CAD layers/blocks, limited semantics | no | GDAL/OGR (verify build) | CAD→GIS is lossy; check DXF driver license |
| CSV (coords) | ✗ | R◐ | no | no | none unless declared | columns only | no | GDAL/OGR | never infer CRS |
| MVT | ✗ | W◐ | yes | tile index | WebMercator tiles | properties, geometry simplification | via tiles | tippecanoe | topology/simplification loss |

## 4. Terrain

| Format | R | W | Streaming | CRS / datum | Notes |
|---|---|---|---|---|---|
| GeoTIFF DEM/DSM/DTM | R◐ | W◐ | partial | horizontal + vertical if declared | role (DSM/DTM) is semantic, not encoded |
| Heightmap (PNG/RAW/TIFF) | ✗ | W◐ | no | usually none | lossy, explicit scale/offset required |
| Quantized Mesh | R◐ via Cesium | W◐ (own tiler: GDAL + quantized-mesh-encoder; CTB/tin-terrain stale) | yes | geodetic, **ellipsoidal** heights | `layer.json`, tiling scheme, bounding volumes, `parentUrl` fallback |
| 3D Tiles terrain | R◐ via Cesium | W◐ (3d-tiles-tools) | yes | ECEF / region | not the same as quantized-mesh terrain |
| Point cloud → DSM/DTM | — | W◐ (PDAL) | — | inherits source CRS | classification/ground filter must be explicit |
| Point cloud → TIN | — | W◐ (PDAL/Open3D) | — | source or target CRS | mesh simplification loss |
| DEM → contour/hillshade/slope | — | W◐ (GDAL) | — | target CRS | derivative products, not source replacement |

## 5. 3D models / BIM

| Format | R | W | Streaming | CRS | Materials/textures | Semantics | Notes |
|---|---|---|---|---|---|---|---|
| OBJ/MTL | ✗ | R◐ | no | none | basic | none | units/axis ambiguous |
| FBX | ✗ | R◐ (Assimp) | no | none | rich | limited | FBX SDK proprietary; Assimp importer BSD-3, no guarantee of full fidelity |
| STL | ✗ | R◐ | no | none | none (except color extensions) | none | print-oriented |
| PLY mesh | ✗ | R◐ | no | none | vertex colors/normals | none | shares format with point clouds |
| glTF / GLB | R◐ (Cesium/three) | W◐ | partial | none (must be placed) | PBR + textures | node hierarchy, metadata extensions | +Y up, meters convention; Draco/meshopt |
| 3D Tiles (b3dm/i3dm) | R◐ (Cesium) | W◐ | yes | ECEF + `RTC_CENTER` | embedded glTF | tileset metadata | tile hierarchy is lossy vs BIM model tree |
| IFC | ✗ | R◐ (IfcOpenShell/web-ifc) | no | `IfcMapConversion`/site (IFC4) | limited | full BIM properties | IfcOpenShell LGPL-3, web-ifc MPL-2.0; geometry conversion is lossy |
| Revit/NWD, SketchUp | ✗ | ✗ | — | — | — | — | proprietary SDK/ODA required; not in scope without a license |

## 6. Loss classes (must be shown to the user before conversion)

| Class | Examples |
|---|---|
| Container-only (lossless content) | GeoTIFF → COG, LAS → LAZ, Potree 1.x → 2.0 (verify attributes) |
| Layout/optimization | LAS → COPC/EPT/Potree (LOD + index, source order lost) |
| Attribute loss | LAS → 3D Tiles without custom attributes; Shapefile field truncation; GeoJSON extra CRS |
| CRS/datum loss | GeoJSON (WGS84 only), heightmap, mesh formats; vertical datum dropped |
| Precision loss | scaled-int quantization, float32 mesh positions, text XYZ |
| Semantic loss | E57 scans/images, IFC properties, CAD layers, DSM/DTM role, classification meaning |
| Topology loss | vector tiling/simplification, mesh LOD |

## 7. Rules

1. A pair not listed as a tested pipeline is **not** a supported conversion, even if both
   formats appear in the matrix.
2. Every conversion produces a manifest with `loss` entries for the classes above.
3. Formats without CRS require an explicit user-declared CRS or are rejected for geospatial
   output; they may still be accepted for local, non-georeferenced use.
4. 3D Tiles output is georeferenced ECEF; it is not a drop-in replacement for a local mesh.
5. The matrix must be updated with a test reference before a row is promoted from ◐ to ✅.
