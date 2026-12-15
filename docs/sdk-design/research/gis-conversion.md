# GIS Conversion Research — Raster, Terrain, Vector, and Geospatial Correctness

**Status:** design research only. No production code, pipeline, or dependency changed.
**Scope:** VisoraQ data pipeline: GeoTIFF/orthophoto, DEM/DSM/DTM/point cloud, Shapefile/GeoJSON/GeoPackage/KML/DXF/CSV.
**Method:** upstream documentation and release/license files, read 2026-12-15. No GDAL/PROJ/PDAL binaries were installed in this workspace, so commands below are documentation-backed, not executed here. Claims marked **unverified** were not confirmed by a primary source or runtime test.

## 0. Recommended stack (short form)

| Layer | Recommendation | Why |
|---|---|---|
| Raster warping / reprojection | GDAL CLI (`gdalwarp`, `gdal_translate`, `gdaladdo`, `gdal2tiles`) in a backend container | Native COG, MBTiles, MVT/PMTiles vector, GeoTIFF, JP2OpenJPEG; MIT |
| Raster archive | COG for “one object, range reads”; MBTiles for legacy tile stacks; PMTiles for serverless raster/vector delivery | COG is a GeoTIFF profile; PMTiles is a single-file archive; MBTiles is SQLite |
| Terrain generation | Own GDAL/Python tiler: `gdalwarp` → mesh (`pymartini`/`pydelatin`) → `quantized-mesh-encoder` | GDAL has no quantized-mesh writer; CTB is stale; avoids Cesium ion |
| Terrain fallback | Global low-zoom quantized-mesh layer as `parentUrl` of regional layer | Quantized-mesh `layer.json` defines `parentUrl`, availability, projection, scheme |
| Point cloud → DSM/DTM | PDAL CLI in a container (`filters.smrf`, `writers.gdal`) | Mature ground classification and rasterization; BSD-3 |
| Vector conversion | GDAL/OGR (`ogr2ogr`) | One driver model for Shapefile, GeoPackage, GeoJSON, KML/KMZ, DXF, CSV |
| Large vector tiles | Tippecanoe (BSD-2) → MBTiles/PMTiles; `pmtiles` CLI (BSD-3) to convert | Better overview generation than GDAL for large datasets; PMTiles output since 2.17 |
| Small vector tiles | GDAL MVT/MBTiles/PMTiles drivers | No extra tool; write support requires GDAL built with SQLite + GEOS; PMTiles vector-only |
| Geospatial correctness | PROJ 9.x via GDAL; explicit CRS/vertical metadata; control-point + round-trip tests | GDAL 3+ honours authority axis order; PROJ handles geoid/grid shifts |

**Do not use as a dependency:** Cesium ion (hosted proprietary service), ECW/MrSID SDKs (commercial), Cesium Terrain Builder as an unmaintained long-term component, Cesium ion “world terrain” as the only global fallback.

## 0.1 Version / license baseline

| Tool | Version observed | License | Evidence |
|---|---|---|---|
| GDAL | 3.11 docs read; current release line 3.13.4, with 3.14.0beta1 also listed (both 2026-12) | MIT | <https://github.com/OSGeo/gdal/blob/master/LICENSE.TXT>, <https://github.com/OSGeo/gdal/releases> |
| PROJ | 9.9.0 (2026-09-15); 9.9.1RC1 (2026-12-10) | MIT | <https://github.com/OSGeo/PROJ/blob/master/COPYING>, <https://github.com/OSGeo/PROJ/releases> |
| PDAL | 2.10.2 (2026-06-12) | BSD-3-Clause | <https://github.com/PDAL/PDAL/blob/master/LICENSE.txt>, <https://github.com/PDAL/PDAL/releases> |
| CesiumJS | 1.148 docs referenced | Apache-2.0 | <https://github.com/CesiumGS/cesium/blob/main/LICENSE.md> |
| cesium-terrain-builder (CTB) | last commit 2018-03-23 | Apache-2.0 | <https://github.com/geo-data/cesium-terrain-builder>, repo commit feed |
| tin-terrain | last commit 2023-03-08; README says archived / no longer maintained | MIT | <https://github.com/heremaps/tin-terrain> |
| quantized-mesh-encoder | 0.5.0 | MIT | <https://github.com/kylebarron/quantized-mesh-encoder/blob/master/LICENSE> |
| Tippecanoe | 2.x; PMTiles output documented for 2.17+ | BSD-2-Clause | <https://github.com/felt/tippecanoe/blob/main/LICENSE.md>, <https://docs.protomaps.com/pmtiles/create> |
| PMTiles reference implementation / spec | spec v3 | BSD-3-Clause reference impl; spec public domain/CC0 where applicable | <https://github.com/protomaps/PMTiles/blob/main/LICENSE> |
| go-pmtiles (`pmtiles` CLI) | current release | BSD-3-Clause | <https://github.com/protomaps/go-pmtiles/blob/main/LICENSE> |
| OpenJPEG (JPEG 2000) | 2.x | BSD-2-Clause | <https://github.com/uclouvain/openjpeg/blob/master/LICENSE> |
| GEOS (required by GDAL MVT/PMTiles write and `-makevalid`) | 3.x | LGPL-2.1 (treat as LGPL-2.1-only unless legal confirms otherwise) | <https://github.com/libgeos/geos/blob/main/COPYING> |
| libkml (KML/KMZ driver) | 1.3+ | BSD-3-Clause | <https://github.com/libkml/libkml/blob/master/COPYING> |
| rio-pmtiles (raster → PMTiles) | 1.2.2 | MIT | <https://pypi.org/project/rio-pmtiles/>, <https://github.com/protomaps/rio-pmtiles> |

> Version note: GDAL documentation URLs below point at the 3.11 manual because that is the manual read for this note. The driver/program behaviour cited is present in the current 3.13/3.14 line unless explicitly version-gated; re-check on the pinned container version before implementation.

---

## 1. Raster

### 1.1 Format decision table

| Need | Target | Native GDAL path | Caveat |
|---|---|---|---|
| Preserve a georeferenced image for random/range reads | COG (GeoTIFF profile) | `gdal_translate -of COG`, `gdalwarp -of COG` | COG is one file, not a z/x/y pyramid; editing breaks layout |
| Web slippy-map imagery | XYZ or TMS directory | `gdal2tiles` (`--xyz` for XYZ; default TMS) | Non-Byte input is clamped to Byte — never feed Int16 DEM directly |
| Legacy SQLite tile store | MBTiles | `gdal_translate -of MBTILES`; `gdalwarp -of MBTILES` | Raster MBTiles is EPSG:3857; tile format PNG/JPEG/WEBP |
| Single-file serverless tiles | PMTiles | `pmtiles convert`; `rio-pmtiles` for GeoTIFF→raster PMTiles | GDAL’s PMTiles driver is **vector-only**; do not expect `gdal_translate -of PMTILES` for imagery |
| Pyramid of ordinary GeoTIFF tiles | tiled GeoTIFF directory | `gdal_retile` | Not a TMS/XYZ tree; for imagery pyramids, not web maps |
| JPEG 2000 archive | JP2/J2K | JP2OpenJPEG driver | ECW/MrSID codecs require proprietary SDKs |

### 1.2 What GDAL does natively (confirmed)

| Capability | Program / driver | Evidence |
|---|---|---|
| COG creation, internal tiling, overviews, reprojection, mask | COG driver (`CreateCopy`), `gdal_translate -of COG`, `gdalwarp -of COG` | <https://gdal.org/en/release-3.11/drivers/raster/cog.html> |
| COG tiling scheme alignment (`TILING_SCHEME=GoogleMapsCompatible`, `TARGET_SRS`, `RES`, `EXTENT`) | COG creation options | same |
| GeoTIFF 1.1 when a vertical CRS/3D CRS is present (`GEOTIFF_VERSION=AUTO`) | COG driver | same |
| Warp/reproject/clip/mosaic | `gdalwarp` | <https://gdal.org/en/release-3.11/programs/gdalwarp.html> |
| Overviews | `gdaladdo`, COG `OVERVIEWS=AUTO` | <https://gdal.org/en/release-3.11/programs/gdaladdo.html> |
| Mosaic VRT | `gdalbuildvrt` | <https://gdal.org/en/release-3.11/programs/gdalbuildvrt.html> |
| Retile / pyramid of files | `gdal_retile` | <https://gdal.org/en/release-3.11/programs/gdal_retile.html> |
| TMS/XYZ tiles + KML + viewers | `gdal2tiles` | <https://gdal.org/en/release-3.11/programs/gdal2tiles.html> |
| Raster MBTiles read/write | MBTiles driver | <https://gdal.org/en/release-3.11/drivers/raster/mbtiles.html> |
| Vector MVT / MBTiles / PMTiles | MVT, MBTiles, PMTiles drivers | <https://gdal.org/en/release-3.11/drivers/vector/mvt.html>, <https://gdal.org/en/release-3.11/drivers/vector/pmtiles.html> |
| JPEG 2000 (open codec) | JP2OpenJPEG | <https://gdal.org/en/release-3.11/drivers/raster/jp2openjpeg.html> |
| Contours from DEM | `gdal_contour` | <https://gdal.org/en/release-3.11/programs/gdal_contour.html> |
| Hillshade / slope / aspect / TRI / TPI / roughness | `gdaldem` | <https://gdal.org/en/release-3.11/programs/gdaldem.html> |
| Quantized mesh terrain | **No GDAL driver** | Raster driver list: <https://gdal.org/en/release-3.11/drivers/raster/index.html> |

**Important:** GDAL has no quantized-mesh writer and no heightmap terrain driver. Terrain needs a third-party encoder or an own tiler. This is the single biggest “GDAL does not do it” gap in the pipeline.

### 1.3 Reprojection, resampling, overviews, mosaicking, clipping, tiling

| Step | Command pattern | Notes |
|---|---|---|
| Reproject | `gdalwarp -s_srs EPSG:32633 -t_srs EPSG:3857 in.tif out.tif` | Set `-s_srs` explicitly if the source CRS is missing; do not rely on an assumed EPSG |
| Resample | `-r near\|bilinear\|cubic\|cubicspline\|lanczos\|average\|rms\|mode\|max\|min\|med\|q1\|q3\|sum` | Default `near`; imagery usually `cubic`/`lanczos`; categorical/DEM masks `near`/`mode` |
| Align to tile grid | `-tap` / `-tr` / `-te` | `-tap` aligns extent to resolution; it does not guarantee alignment to an external TMS grid |
| Clip | `-cutline aoi.gpkg -crop_to_cutline` | Since 3.9, `-cutline` also accepts WKT; `-cutline_srs` overrides CRS |
| NoData | `-srcnodata`, `-dstnodata` | Masked source values are excluded from interpolation |
| Build mosaic | `gdalbuildvrt mosaic.vrt tile1.tif tile2.tif` then `gdal_translate -of COG mosaic.vrt out.tif` | VRT is a recipe, not a copy |
| Build overviews | `gdaladdo -r average in.tif 2 4 8 16` | Powers of two; COG generates automatically |
| XYZ tiles | `gdal2tiles --xyz -p mercator -z 12-18 -r average --tiledriver=WEBP in.tif out_dir/` | Default TMS has y=0 at south; `--xyz` flips to north |
| MBTiles | `gdal_translate -of MBTILES -co TILE_FORMAT=WEBP in.tif out.mbtiles` | Driver reprojects to EPSG:3857 automatically on CreateCopy |
| PMTiles (vector) | `ogr2ogr -f PMTiles out.pmtiles in.gpkg` | Uses MVT encoding; max zoom 22 |
| PMTiles (raster) | `rio pmtiles in.tif out.pmtiles --format WEBP --resampling bilinear` | Not a GDAL raster driver; see <https://docs.protomaps.com/pmtiles/create> |

Resampling method choice matters more than format:

| Data | Preferred resampling | Reason |
|---|---|---|
| Orthophoto / RGB | `average` for overviews, `cubic`/`lanczos` for warp | Avoid aliasing; `average` matches gdal2tiles default |
| DEM / elevation | `bilinear` or `cubic`; `average` only for overviews | Do not invent peaks; nearest preserves samples but looks blocky |
| Categorical / masks / land cover | `near` or `mode` | Never interpolate class IDs |
| Panchromatic / sharp edges | `cubic` or `lanczos` | Balance ringing vs blur |

### 1.4 Multiband, nodata, alpha

| Concern | GDAL behaviour | Evidence |
|---|---|---|
| Band order | `gdalwarp -b/-srcband` selects and reorders bands; COG `INTERLEAVE=PIXEL/BAND/TILE` (3.11) | gdalwarp/COG docs |
| Alpha | Input alpha is carried; `-dstalpha` creates one; `-nosrcalpha` drops it | gdalwarp docs |
| NoData | `-srcnodata` / `-dstnodata`; MBTiles omits fully transparent tiles | gdalwarp/MBTiles docs |
| JPEG in COG | 3/4-band JPEG may select YCbCr 4:2:2; alpha becomes 1-bit DEFLATE mask | COG docs |
| MBTiles tile formats | PNG, PNG8, JPEG, WEBP; JPEG drops alpha | MBTiles docs |
| gdal2tiles non-Byte input | Clamped to Byte → wrong values | gdal2tiles docs explicitly warn |

**Do not assume** a 3-band raster is RGB, or that band 1 is elevation. Read `gdalinfo` band `ColorInterp` and the source metadata.

### 1.5 MBTiles vs PMTiles tooling

| Tool | MBTiles | PMTiles | License / note |
|---|---|---|---|
| GDAL | Raster + vector read/write | Vector read/write only | MIT; PMTiles added 3.8; always EPSG:3857; max zoom 22 |
| Tippecanoe | Writes MBTiles | Writes PMTiles directly (2.17+) | BSD-2; vector only |
| `pmtiles` CLI (go-pmtiles) | Converts from MBTiles | Reads/writes/serves/upload | BSD-3; format-agnostic conversion, so works for raster MBTiles too |
| rio-pmtiles | — | GeoTIFF → raster PMTiles | MIT; uses Rasterio/GDAL |
| tippecanoe alternatives | Planetiler (Apache-2.0, Java), tilemaker (WTFPL) | Planetiler can emit PMTiles | Planetiler is planet-scale OSM-oriented; tilemaker is OSM-only and its PMTiles output is unclustered |

PMTiles spec v3 and `layer.json`-style metadata: <https://github.com/protomaps/PMTiles>. GDAL PMTiles driver requires MBTiles-style JSON metadata with `vector_layers`; it does not stitch geometries across tiles (<https://gdal.org/en/release-3.11/drivers/vector/pmtiles.html>).

### 1.6 JPEG 2000 and proprietary codecs

| Codec | GDAL driver | License / constraint | Recommendation |
|---|---|---|---|
| JPEG 2000 (open) | `JP2OpenJPEG` (OpenJPEG ≥ 2.1) | OpenJPEG BSD-2-Clause; patent caveat in its license text | Safe default for JP2 read/write |
| JPEG 2000 via ERDAS ECW/JP2 SDK | `JP2ECW` | SDK v5.x: free desktop decode; compression, server deployment, or unlimited mobile decode require a Hexagon license | Avoid in server pipeline unless customer supplies license |
| MrSID | `MrSID` | Extensis DSDK is “not free software”; contact Extensis | Avoid; convert at ingest with a licensed tool if unavoidable |
| JPEG 2000 via Kakadu | `JP2KAK` | Proprietary Kakadu license | Avoid |
| ECW | `ECW` | Proprietary ECW SDK | Avoid |

Evidence: <https://gdal.org/en/release-3.11/drivers/raster/jp2ecw.html>, <https://gdal.org/en/release-3.11/drivers/raster/mrsid.html>, <https://gdal.org/en/release-3.11/drivers/raster/jp2openjpeg.html>.

**Observable failure mode:** a stock GDAL build without ECW/MrSID SDKs reports the file as unrecognized. A pipeline must detect this at ingest and either reject the asset with a clear reason or route it to a licensed conversion service. Do not silently fall back to a lossy RGB conversion.

### 1.7 Recommended raster pipeline

```sh
# 1. Inspect, never assume
gdalinfo -json -stats in.tif > in.info.json

# 2. Reproject + clip to AOI (explicit source CRS; vertical shift caveat below)
gdalwarp -overwrite \
  -s_srs EPSG:32633 -t_srs EPSG:3857 \
  -tr 0.25 0.25 -r cubic -tap \
  -srcnodata 0 -dstnodata 0 \
  -cutline aoi.gpkg -crop_to_cutline \
  in.tif work/ortho_3857.tif

# 3a. COG for archival / dynamic range reads
gdal_translate -of COG \
  -co COMPRESS=JPEG -co QUALITY=85 -co OVERVIEWS=AUTO \
  work/ortho_3857.tif out/ortho.tif

# 3b. XYZ tiles for a web map
gdal2tiles --xyz -p mercator -z 12-18 -r average \
  --tiledriver=WEBP --processes=8 \
  work/ortho_3857.tif out/tiles/

# 3c. MBTiles for a legacy tile server, then PMTiles for object storage
gdal_translate -of MBTILES -co TILE_FORMAT=WEBP -co QUALITY=80 \
  work/ortho_3857.tif out/ortho.mbtiles
pmtiles convert out/ortho.mbtiles out/ortho.pmtiles
```

For pure COG plus dynamic tile serving, a COG-aware tile server (e.g. TiTiler, <https://github.com/developmentseed/titiler>) avoids materializing every zoom. That is a serving choice, not a conversion requirement; verify the chosen server’s license separately.

### 1.8 Raster “do not assume” list

- Do not assume `gdal2tiles` writes MBTiles or PMTiles. It writes a directory; MBTiles/PMTiles are separate drivers/tools.
- Do not assume `gdal2tiles` preserves Int16/UInt16 elevation. It clamps to Byte.
- Do not assume `gdal_retile` output is a slippy-map tree. It is a numbered pyramid of files.
- Do not assume GDAL can write raster PMTiles. Its PMTiles driver is vector-only.
- Do not assume PMTiles is an imagery format in every stack. PMTiles is a container; raster support depends on the producer/consumer.
- Do not assume MBTiles stores EPSG:4326. GDAL’s MBTiles driver is always EPSG:3857.
- Do not assume a COG stays optimized after editing. GDAL rejects update unless `IGNORE_COG_LAYOUT_BREAK=YES`, and the layout is then broken.
- Do not assume JPEG-in-COG preserves alpha. Alpha becomes a separate 1-bit mask.
- Do not assume every GDAL build has ECW/MrSID/Kakadu. They are optional proprietary SDKs.

---

## 2. Terrain

### 2.1 Quantized mesh vs heightmap

| Format | Structure | Cesium support | Producer |
|---|---|---|---|
| Quantized mesh 1.0 | Quadtree of gzipped meshes; `layer.json` manifest | `CesiumTerrainProvider` | Cesium ion, CTB (`-f Mesh`), tin-terrain, own encoder |
| Heightmap 1.0 | Quadtree of 65×65 heightmap tiles | `CesiumTerrainProvider` | CTB, Cesium ion legacy tooling |

Cesium documents both formats in `CesiumTerrainProvider` (<https://cesium.com/learn/cesiumjs/ref-doc/CesiumTerrainProvider.html>). Quantized mesh is preferred for new work: it carries an explicit mesh, min/max heights, bounding sphere, horizon occlusion point, edge indices for skirts, and optional normals/water mask.

Quantized-mesh tile header (verified in spec):

| Field | Purpose |
|---|---|
| `CenterX/Y/Z` (ECEF doubles) | Tile center |
| `MinimumHeight` / `MaximumHeight` | Height range for decoding 16-bit heights and analysis |
| `BoundingSphereCenterX/Y/Z`, `Radius` | Culling |
| `HorizonOcclusionPointX/Y/Z` | Horizon culling |
| `u[]`, `v[]`, `height[]` | 0..32767 tile-local coordinates, zig-zag delta encoded |
| Triangle indices | `IndexData16` or `IndexData32`, high-water-mark encoded |
| West/South/East/North edge indices | Skirt generation / crack hiding |
| Extensions | Oct-encoded normals, water mask, metadata |

Evidence: <https://github.com/CesiumGS/quantized-mesh>.

### 2.2 DEM → quantized mesh: tool matrix

| Tool | Input | Output | Maintenance | License | Verdict |
|---|---|---|---|---|---|
| GDAL alone | GeoTIFF DEM | GeoTIFF/COG/MBTiles imagery | Active | MIT | **Cannot produce quantized mesh** |
| cesium-terrain-builder (`ctb-tile -f Mesh`) | GDAL DEM | Heightmap or quantized mesh | Last commit 2018-03-23; effectively unmaintained | Apache-2.0 | Use only as a reference implementation; not a long-term dependency |
| tin-terrain (`dem2tin`) | GeoTIFF heightmap | `.obj` or quantized-mesh pyramid | Last commit 2023-03-08; README says archived/no longer maintained | MIT | Reference/benchmark; fork if adopted |
| quantized-mesh-encoder | Numpy `positions` + `indices` | Quantized-mesh tile bytes | Active library, small scope | MIT | **Recommended encoder**; pair with a mesher |
| pymartini / pydelatin | DEM tile → mesh | Numpy mesh | Active | MIT | Recommended meshers (verify pinned versions) |
| Cesium ion pipeline | DEM | Quantized mesh | Hosted | Proprietary service | **Excluded**; no self-host, account/terms dependency |
| Own GDAL Python tiler | DEM + `layer.json` | Quantized mesh | Ours | MIT/own | Recommended for regional + fallback control |

CTB details from its README: first band only; NoData is not handled and must be filled before tiling; input should be WGS84 for best performance; overviews speed tile generation (<https://github.com/geo-data/cesium-terrain-builder>). These are exactly the failure modes an automated pipeline must guard against.

### 2.3 DEM → heightmap

Cesium heightmap 1.0 is a quadtree of 65×65 tiles (Cesium source sets `heightmapWidth = 65`; see <https://github.com/CesiumGS/cesium/blob/main/packages/engine/Source/Core/CesiumTerrainProvider.js>). There is no GDAL heightmap driver. Options:

1. CTB legacy heightmap output (stale, first-band/no-NoData caveats).
2. Own writer: read 65×65 windows with GDAL Python, encode int16 heights plus child-availability flags, gzip. Validate against Cesium’s `HeightmapTerrainData` expectations.
3. Prefer quantized mesh for new pipelines; heightmap is mainly compatibility.

If heightmap is required, keep it as a compatibility output, not the primary terrain format.

### 2.4 DSM / DTM / point cloud paths

| Product | Input | Pipeline | Output |
|---|---|---|---|
| DSM | Point cloud, all/first returns | PDAL `filters.range` (ReturnNumber) → `writers.gdal` `output_type=max` (or `idw`) | GeoTIFF DSM |
| DTM | Point cloud | PDAL `filters.smrf` (preferred) or `filters.pmf`; keep `Classification==2`; `writers.gdal` `output_type=mean` or `min`, `binmode`/`window_size` to fill gaps | GeoTIFF DTM |
| DTM from existing DEM | DEM | `gdalwarp`/`gdal_translate`; fill NoData before tiling | GeoTIFF DTM |
| Terrain mesh | DEM | Reproject to EPSG:4326 (or 3857), mesh per tile, encode quantized mesh | `layer.json` + `{z}/{x}/{y}.terrain` |
| Contours | DEM/DTM | `gdal_contour -a elev -i 10 dem.tif contours.gpkg` | Vector lines/polygons |
| Hillshade | DEM/DTM | `gdaldem hillshade dem.tif hillshade.tif -z 2 -az 315 -alt 45` | Byte raster |
| Slope | DEM/DTM | `gdaldem slope dem.tif slope.tif -p` (percent) | Float32 raster |
| Aspect | DEM/DTM | `gdaldem aspect dem.tif aspect.tif` | Float32 0–360° |

PDAL `writers.gdal` verified options: `resolution` required; `radius` defaults to `resolution * sqrt(2)`; `output_type` supports `min,max,mean,idw,count,stdev,all` plus `p<i>` percentiles; `nodata` defaults depend on type; `window_size` fills empty cells by IDW from neighbours; `binmode` restricts to points inside the pixel; SRS comes from the data unless overridden (<https://pdal.io/en/stable/stages/writers.gdal.html>).

PDAL ground filters:

- `filters.smrf`: Simple Morphological Filter; defaults `scalar=1.25`, `slope=0.15`, `threshold=0.5`, `window=18.0`; marks ground as `Classification=2`; PDAL docs explicitly say it performs better with fewer degenerate behaviours than PMF (<https://pdal.io/en/stable/stages/filters.smrf.html>).
- `filters.pmf`: Progressive Morphological Filter; defaults `cell_size=1`, `slope=1.0`, `initial_distance=0.15`, `max_distance=2.5`, `max_window_size=33`; docs warn PMF has degenerate behaviours and recommend SMRF (<https://pdal.io/en/stable/stages/filters.pmf.html>).

Example PDAL pipelines:

```json
[
  "input.laz",
  { "type": "filters.smrf" },
  { "type": "filters.expression", "expression": "Classification == 2" },
  { "type": "writers.gdal", "filename": "dtm.tif", "resolution": 0.5,
    "output_type": "mean", "binmode": true, "window_size": 2 }
]
```

```json
[
  "input.laz",
  { "type": "filters.range", "limits": "ReturnNumber[1:1]" },
  { "type": "writers.gdal", "filename": "dsm.tif", "resolution": 0.5,
    "output_type": "max" }
]
```

Verification: compare DTM/DSM at surveyed control points; inspect histograms for NoData holes; do not accept a DTM whose `gdalinfo -stats` min/max differs from the source point cloud by more than the expected vertical tolerance.

### 2.5 Point cloud → TIN

| Option | Tool | Notes |
|---|---|---|
| Delaunay TIN | PDAL `filters.delaunay` → `writers.ply` with `faces: true` | Only 2D Delaunay on X/Y; no breaklines; suitable per-tile, not planet-scale |
| TIN from DEM | tin-terrain `dem2tin` | Input is raster, not raw points; output `.obj` or quantized mesh |
| Interpolated raster from points | `gdal_grid` (`linear`, `invdist`, …) | Produces raster, not a TIN; `linear` is Delaunay-based interpolation |
| Commercial / GPL | LAStools `las2tin`, CGAL, MeshLab, QGIS TIN | License risk: CGAL is mixed LGPL/GPL; MeshLab/QGIS GPL; LAStools commercial. Do not embed in a closed-source product. |

PDAL `filters.delaunay` evidence: <https://pdal.io/en/stable/stages/filters.delaunay.html>. For large point clouds, tile first (`filters.splitter`/`filters.chipper`) and build per-tile TINs; a single global Delaunay is neither memory-safe nor LOD-friendly.

### 2.6 Multi-resolution regional terrain + global fallback

Quantized-mesh `layer.json` is the contract. Verified fields from the spec (<https://github.com/CesiumGS/quantized-mesh/blob/main/SPECIFICATION.md>):

| Field | Required | Meaning |
|---|---|---|
| `format` | no | `"quantized-mesh-1.0"` |
| `tiles` | **yes** | URL template array, typically `["{z}/{x}/{y}.terrain?v={version}"]`; length 1 |
| `maxzoom` | **yes** | Maximum available level |
| `minzoom` | no | Default 0; some clients ignore >0 |
| `projection` | no | `EPSG:4326` (default) or `EPSG:3857` |
| `scheme` | no | Only valid value is `"tms"`; Y increases south→north |
| `bounds` | no | `[west,south,east,north]` degrees; **not used for tile placement**, may be ignored |
| `available` | no | Availability rectangles per level |
| `metadataAvailability` | no | Level stride for per-tile availability metadata; overrides `available` |
| `parentUrl` | no | Parent `layer.json` to layer on top of; availability/extensions/attribution lookups continue there |
| `extensions` | no | e.g. `octvertexnormals`, `watermask`, `metadata` |

**Design:** publish a global fallback layer at low zoom (e.g. 0–8) as the parent, and a regional high-resolution layer (e.g. 9–18) with `parentUrl` pointing at the global layer. Keep the same `projection` and `scheme` in both. Populate `available` rectangles honestly; clients use them to decide whether a child exists. Do not rely on `bounds` for placement.

Caveat: the spec defines `parentUrl`, but CesiumJS runtime support for arbitrary chained parent layers is **unverified** in this research. Test `CesiumTerrainProvider.fromUrl(regionalUrl)` against a two-layer fixture before committing to the design. If chaining is unsupported in the pinned Cesium version, implement fallback in the tile server (serve regional tiles when present, otherwise proxy global tiles) rather than in the client.

**Tile scheme:** EPSG:4326 has 2 root tiles; EPSG:3857 has 1. `scheme` is `tms` in `layer.json`; XYZ/slippy Y must be flipped at generation/serving. Do not mix a TMS tile tree with a slippy client.

**Bounding volumes:** each tile carries its own center, min/max height, bounding sphere, and horizon occlusion point. These must be recomputed from the actual mesh; copying them from a neighbouring tile or from the source DEM extent causes culling holes and floating tiles.

### 2.7 Terrain metadata requirements

| Metadata | Where | Must validate |
|---|---|---|
| Horizontal CRS + realization | `layer.json.projection` + generation manifest | EPSG:4326 vs 3857 matches tile scheme; datum/epoch documented |
| Vertical datum / height type | generation manifest | Orthometric vs ellipsoidal; geoid model name/version/grid; Cesium expects WGS84 ellipsoidal heights |
| Vertical unit | manifest | Metres vs international/US survey feet; scale applied before encoding |
| Tiling scheme | `layer.json.projection`, `scheme` | TMS vs slippy; root tile count; Y direction |
| Zoom range | `minzoom`, `maxzoom` | Tiles exist for every advertised level; no gaps |
| Availability | `available` / `metadataAvailability` | Rectangles reflect actual tiles; child availability correct |
| Tile template + version | `tiles` | `{z}/{x}/{y}` and cache-busting `v={version}` |
| Bounds | `bounds` | Informational only; do not drive placement |
| Attribution / license | `attribution` + manifest | Source license compatible with redistribution |
| Provenance | manifest | Source DEM checksum, tool versions, processing parameters, generation time |

### 2.8 Recommended terrain pipeline

```sh
# 1. Normalize DEM to WGS84 and, if needed, orthometric -> ellipsoidal
#    Use an explicit compound CRS / PROJ pipeline; do not assume the DEM is ellipsoidal.
gdalwarp -overwrite -t_srs EPSG:4326 -r cubic dem.tif work/dem_4326.tif

# 2. Fill NoData before tiling (CTB and most tilers do not handle it)
gdal_fillnodata.py work/dem_4326.tif work/dem_filled.tif

# 3. Generate per-tile meshes (Python; pymartini/pydelatin) and encode
#    quantized-mesh-encoder.encode(f, positions, indices, bounds=[...])
#    Write {z}/{x}/{y}.terrain (gzip) and one layer.json per layer.

# 4. Validate: read back every tile header, check min/max heights,
#    bounding sphere contains all vertices, edge indices exist, no NaNs.
```

Do not use `gdal2tiles` for terrain: it produces image tiles and clamps non-Byte data. Do not feed a DEM to an imagery tiler and label the result “terrain”.

### 2.9 Terrain “do not assume” list

- Do not assume GDAL can emit quantized mesh or heightmap terrain.
- Do not assume CTB is maintained or handles NoData. It does neither (README, last commit 2018).
- Do not assume tin-terrain is maintained. Its README says archived.
- Do not assume a DEM is ellipsoidal. Most national DEMs are orthometric (MSL/geoid); Cesium quantized-mesh heights are relative to the WGS84 ellipsoid.
- Do not assume `layer.json.bounds` controls tile placement. It is informational.
- Do not assume every client supports `parentUrl`; test the pinned CesiumJS version.
- Do not assume a single global mesh is acceptable. Use a low-zoom global fallback plus regional high-resolution tiles.
- Do not assume first band is the DEM, or that NoData is `0`.
- Do not assume all zoom levels exist. Availability must match reality or clients will request 404s.

---

## 3. Vector

### 3.1 Conversion matrix

| Source → target | Command | Notes |
|---|---|---|
| Shapefile → GeoPackage | `ogr2ogr -f GPKG out.gpkg in.shp -nln layer -t_srs EPSG:4326 -makevalid` | GPKG preserves field types better than Shapefile; spatial index on by default |
| Shapefile → GeoJSON | `ogr2ogr -f GeoJSON out.geojson in.shp -lco RFC7946=YES` | RFC 7946 forces WGS84 lon/lat and right-hand rule |
| GeoJSON → MVT directory | `ogr2ogr -f MVT tiles/ in.geojson -dsco MAXZOOM=14 -dsco SIMPLIFICATION=2` | EPSG:3857 by default; requires GEOS + SQLite |
| GeoJSON → MBTiles | `ogr2ogr -f MBTILES out.mbtiles in.geojson` | Same MVT writer; max zoom 22 |
| GeoPackage → vector tiles | `ogr2ogr -f MVT tiles/ in.gpkg -dsco MAXZOOM=14` or `tippecanoe ...` | GDAL is fine for small/medium; Tippecanoe for large |
| GeoPackage → PMTiles | `ogr2ogr -f PMTiles out.pmtiles in.gpkg` | Vector-only; EPSG:3857; max zoom 22 |
| KML/KMZ → GeoJSON | `ogr2ogr -f GeoJSON out.geojson in.kml` (or `in.kmz`) | LIBKML driver needed for KMZ; KML is EPSG:4326 only |
| DXF → GeoPackage | `ogr2ogr -f GPKG out.gpkg in.dxf -nln entities` | DXF has no georeferencing; assign CRS explicitly with `-a_srs` |
| CSV coordinates → features | `ogr2ogr -f GPKG out.gpkg in.csv -oo X_POSSIBLE_NAMES=lon -oo Y_POSSIBLE_NAMES=lat -oo Z_POSSIBLE_NAMES=z` | Fields are strings unless `.csvt` or `-oo AUTODETECT_TYPE=YES`; see docs |
| CSV WKT → features | `ogr2ogr -f GPKG out.gpkg in.csv -oo GEOM_POSSIBLE_NAMES=wkt` | Keeps WKT as geometry |

Evidence: Shapefile driver <https://gdal.org/en/release-3.11/drivers/vector/shapefile.html>; GeoPackage <https://gdal.org/en/release-3.11/drivers/vector/gpkg.html>; GeoJSON <https://gdal.org/en/release-3.11/drivers/vector/geojson.html>; MVT <https://gdal.org/en/release-3.11/drivers/vector/mvt.html>; PMTiles <https://gdal.org/en/release-3.11/drivers/vector/pmtiles.html>; KML <https://gdal.org/en/release-3.11/drivers/vector/kml.html>; LIBKML <https://gdal.org/en/release-3.11/drivers/vector/libkml.html>; DXF <https://gdal.org/en/release-3.11/drivers/vector/dxf.html>; CSV <https://gdal.org/en/release-3.11/drivers/vector/csv.html>.

### 3.2 Vector tooling

| Tool | Role | License | Notes |
|---|---|---|---|
| GDAL/OGR | All format conversion, reprojection, validation, MVT/MBTiles/PMTiles | MIT | Write of MVT needs SQLite + GEOS; PMTiles vector-only |
| Tippecanoe | Large GeoJSON/FlatGeobuf/CSV → MBTiles/PMTiles | BSD-2-Clause | `-zg` auto max zoom; `-z/-Z` explicit; `tile-join` merges; no Shapefile input |
| Planetiler | Planet-scale OSM → PMTiles | Apache-2.0 | Java; overkill for small/medium; profile-driven |
| tilemaker | OSM → MBTiles/PMTiles | WTFPL (permissive, non-OSI) | OSM-only; unclustered PMTiles output needs `pmtiles cluster` |
| `pmtiles` CLI | Convert/merge/serve/upload | BSD-3-Clause | `pmtiles convert in.mbtiles out.pmtiles`; format-agnostic |
| mapbox-vector-tile (Python) | Decode/encode MVT in app code | MIT | Useful for tests/inspection, not a tiler |
| `tile-join` (Tippecanoe) | Merge tilesets/layers | BSD-2-Clause | Works with MBTiles/PMTiles |

Tippecanoe README: input is GeoJSON, FlatGeobuf, or CSV; output is MBTiles; PMTiles direct output is documented by Protomaps for 2.17+ (<https://github.com/felt/tippecanoe>, <https://docs.protomaps.com/pmtiles/create>). Shapefile must be converted first with `ogr2ogr`.

### 3.3 CRS, simplification, validation, index, attributes, topology

| Topic | Rule | Evidence |
|---|---|---|
| CRS transform | Always pass `-t_srs`; source CRS from dataset or explicit `-s_srs` | `ogr2ogr` docs |
| Axis order | GDAL 3+ honours authority order; EPSG:4326 is lat/lon unless `OAMS_TRADITIONAL_GIS_ORDER` is set | <https://gdal.org/en/release-3.11/tutorials/osr_api_tut.html> |
| GeoJSON | RFC 7946 = WGS84 lon/lat; GDAL default is GeoJSON 2008 unless `-lco RFC7946=YES` | GeoJSON driver docs |
| Shapefile | Field names ≤10 chars; 2 GB practical limit (4 GB implementation limit); DBF encoding via `.cpg`/`SHAPE_ENCODING` | Shapefile driver docs |
| GeoPackage | SQLite container, WKB geometry, RTree spatial index extension; one geometry column per table | GPKG driver docs |
| KML | Only EPSG:4326; KMZ read via LIBKML; folders flattened | KML/LIBKML docs |
| DXF | No georeferencing in OGR; `$INSUNITS`/`INSUNITS` creation option for units; AutoCAD 2004 output | DXF docs |
| CSV | Strings by default; `.csvt` or `AUTODETECT_TYPE`; X/Y/Z via `*_POSSIBLE_NAMES` | CSV docs |
| Validation | `ogr2ogr -makevalid` (GEOS) or `-skipinvalid` (3.10+) | `ogr2ogr` docs |
| Simplification | `-simplify <tolerance>` preserves topology per feature, not whole layer; tolerance in source units | `ogr2ogr` docs |
| MVT simplification | GDAL `SIMPLIFICATION` is in integer tile units after quantization, not metres | MVT docs |
| Spatial index | GPKG `SPATIAL_INDEX=YES` default; Shapefile `.shx`; don’t rely on index for one-pass conversion | GPKG/Shapefile docs |
| Attributes | GeoJSON unions heterogeneous properties; Shapefile truncates/renames; CSV infers strings | Driver docs |
| Topology | MVT clips at tile boundaries; GDAL does not stitch across tiles; buffers hide seams; per-tile simplification can crack shared edges | MVT/PMTiles docs |
| Tiling limits | GDAL MVT/MBTiles/PMTiles max zoom 22; default extent 4096; buffer 80; max tile 500 kB / 200k features | MVT/MBTiles/PMTiles docs |

### 3.4 Recommended vector pipeline

```sh
# Small/medium: one GDAL pass, keep GeoPackage as the canonical vector store
ogr2ogr -f GPKG work/aoi.gpkg source.shp \
  -nln features -t_srs EPSG:4326 -makevalid -lco SPATIAL_INDEX=YES

# Optional canonical GeoJSON for exchange (RFC 7946, WGS84 lon/lat)
ogr2ogr -f GeoJSON out/aoi.geojson work/aoi.gpkg -lco RFC7946=YES

# Vector tiles
ogr2ogr -f MVT out/tiles work/aoi.gpkg -dsco MAXZOOM=14 -dsco SIMPLIFICATION=2
# or, for large data / PMTiles:
tippecanoe -zg -o out/aoi.pmtiles -l features out/aoi.geojson
```

Canonical store: GeoPackage, not Shapefile. Shapefile is an exchange format with field-name, encoding, and size limits. GeoJSON is an exchange format; do not use it as the primary store for large layers.

### 3.5 Vector “do not assume” list

- Do not assume GeoJSON is RFC 7946. GDAL writes GeoJSON 2008 by default; RFC 7946 forces WGS84 lon/lat.
- Do not assume EPSG:4326 is lon/lat. GDAL 3/PROJ 6+ use lat/lon for authority-compliant EPSG:4326.
- Do not assume Shapefile survives attribute names/encoding. 10-char names, DBF code page, 2 GB practical limit.
- Do not assume KML can carry a projected CRS. KML output is EPSG:4326.
- Do not assume DXF has a CRS. OGR treats DXF as ungeoreferenced; assign it explicitly.
- Do not assume CSV numeric fields are numeric. They are strings unless typed.
- Do not assume MVT is EPSG:4326. GDAL MVT/MBTiles/PMTiles write EPSG:3857.
- Do not assume GDAL MVT write works in a minimal build. It requires SQLite and GEOS.
- Do not assume a high `MAXZOOM` is valid. GDAL caps at 22; Tippecanoe may choose a higher zoom, but the consumer must support it.
- Do not assume tile-boundary geometry is stitched. GDAL explicitly does not stitch; rendering needs buffers or client-side handling.
- Do not assume `-simplify` preserves layer-wide topology. It preserves topology per feature only.

---

## 4. Geospatial correctness (P0)

### 4.1 CRS and datum checklist

| Item | Must capture | Must validate | Failure if wrong |
|---|---|---|---|
| Source horizontal CRS | EPSG code or WKT2; datum/realization; epoch for dynamic CRS | `gdalinfo` / `ogrinfo` reports a CRS; area of use intersects data | Coordinates transformed as if another datum; metre-to-decimetre errors |
| Target CRS | Explicit EPSG/WKT for every output | Target supports the area; no fallback to “unknown” | Tiles in wrong projection; web map offset |
| Axis order | Authority order vs traditional GIS order | Test with a known point; check `OAMS_TRADITIONAL_GIS_ORDER` usage | Lat/lon swapped; tile requests mirrored |
| Horizontal datum | Datum name + realization | PROJ transformation exists; grid availability | 1–10 m shifts; worse with legacy datums |
| Vertical CRS | Compound CRS (e.g. EPSG:5703 NAVD88) or geoid model | Vertical transformation resolves; grid file present | 10–50 m elevation error in Cesium |
| Height type | Orthometric vs ellipsoidal | Explicit manifest field; source metadata | Objects float/sink by geoid undulation |
| Units | Horizontal and vertical units; feet vs metres | Scale applied once; no double conversion | 3.28× or 0.3048× errors |
| Axis units | Degrees vs metres | Projection parameters; `gdaldem -s` if needed | Wrong slope/hillshade |

Evidence for GDAL axis order and 3D elevation semantics: <https://gdal.org/en/release-3.11/tutorials/osr_api_tut.html>. Note the tutorial’s statement: elevations on a geographic/projected CRS are assumed **ellipsoidal** unless a compound CRS with a vertical CRS is supplied.

### 4.2 Vertical datum and geoid

| Fact | Consequence |
|---|---|
| Cesium quantized-mesh heights are relative to the WGS84 ellipsoid | A DEM in orthometric height (MSL/geoid) must be converted before tiling |
| PROJ supports `+geoidgrids` / vertical grid shifts; `gdalwarp` applies a vertical correction when the SRS has an explicit vertical datum and the input is single-band | Do not hand-wave “just add 30 m”; use the correct geoid grid |
| EGM96/EGM2008/NAVD88/GSIGEO2011 are different surfaces | Record the model and grid version; a single global offset is wrong |
| GDAL COG writes GeoTIFF 1.1 when a vertical CRS/3D CRS is present | Keeps vertical CRS in metadata; older readers may ignore it |

Evidence: PROJ geoid/vertical transformation docs <https://proj.org/en/stable/usage/transformation.html>; Cesium staff statement that quantized-mesh heights are relative to WGS84 ellipsoid <https://community.cesium.com/t/what-geoid-is-used-for-japan-regional-terrain-in-cesium/36981>.

**Cesium-specific rule:** if the source DEM is orthometric, convert to ellipsoidal heights (e.g. EGM96 → WGS84) before meshing. If the source is already ellipsoidal, say so in metadata; do not apply a second geoid correction.

### 4.3 Units, axis order, dataset offset/scale, bounds, precision, floating origin

| Concern | What to record / do | Pitfall |
|---|---|---|
| Dataset offset/scale | GDAL band `Scale`/`Offset`; apply before using DEM values | Int16 DEM with scale 0.1 read as raw integers → 10× error |
| NoData | Band NoData value + mask; fill or mask before interpolation | NoData 0 in a DEM creates a false sea-level pit |
| Bounds | Dataset extent + tile availability; `layer.json.bounds` is informational | Treating `bounds` as authoritative for tile placement |
| Precision | Source dtype, coordinate precision, output quantization | Float32 DEM loses cm precision at large magnitudes; 16-bit height quantization limits vertical resolution |
| Floating origin | Keep CPU/ECEF positions in double; render relative to a local origin or tile center; GPU float32 cannot hold ECEF at metre precision | Jitter/z-fighting at 6.4e6 m ECEF magnitudes |
| Tile-local coordinates | Quantized mesh u/v/height are 0..32767 relative to tile bounds | Reusing global coordinates or wrong tile bounds → collapsed/distorted mesh |
| Dateline / poles | Reproject and split geometries; Web Mercator cannot represent poles | Wrapped geometry or missing polar tiles |

Floating-origin rationale: IEEE-754 float32 has a 24-bit significand; at ECEF radius ≈ 6.4×10⁶ m the spacing is ≈ 0.5–1 m. A WebGL `Float32Array` of ECEF positions therefore cannot represent centimetre-level placement. Use double-precision CPU math and a local ENU/floating origin at render time; quantized-mesh tiles are already tile-local, which is the right pattern.

### 4.4 Validation and tests

**Control points**

1. Pick ≥3 surveyed points per dataset with known horizontal coordinates and height.
2. Transform source → target with `gdaltransform`/`cs2cs`; compare to expected target coordinates. Tolerance: < 1 cm for projected↔geographic round-trip, < 5 cm for datum shifts (unless the source datum requires a grid and the grid is absent).
3. Sample the generated DEM/terrain at the control points; compare orthometric/ellipsoidal height with the declared vertical reference. Tolerance: ≤ 2× source vertical accuracy.
4. For imagery, verify a known feature’s pixel position and scale in the COG/tiles.

```sh
# Horizontal round-trip
echo "500000 5000000" | gdaltransform -s_srs EPSG:32633 -t_srs EPSG:4326
echo "15.0 45.0" | gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32633

# PROJ operation and grid availability
projinfo -s EPSG:32633 -t EPSG:4326 --spatial-test intersects
projinfo -s "EPSG:4326+5773" -t EPSG:4979 --spatial-test intersects

# Raster metadata and checksum
gdalinfo -json -stats out.tif | jq '.coordinateSystem, .bands[] | {type,noDataValue,scale,offset}'
gdalinfo -checksum out.tif
```

**Round-trip**

```sh
ogr2ogr -f GPKG rt1.gpkg src.gpkg -t_srs EPSG:3857 -makevalid
ogr2ogr -f GPKG rt2.gpkg rt1.gpkg -t_srs EPSG:4326 -makevalid
ogrinfo -so rt2.gpkg layer
```

Compare feature counts, geometry types, attribute schema, and vertex coordinates within tolerance. A round-trip that changes the CRS axis order or drops a vertical CRS is a failure even if the file opens.

**Terrain-specific**

- Read every `.terrain` header; assert `MinimumHeight <= MaximumHeight`, bounding sphere contains all decoded vertices, edge indices reference valid vertices, and no NaN/Inf.
- Render a regional tile over the global fallback at multiple camera distances; inspect seams and culling holes.
- Check that availability rectangles match the actual tile set (no 404s for advertised children).
- Compare a sampled terrain height against the source DEM at the same lon/lat (after vertical conversion).

**Vector-specific**

- `ogr2ogr -makevalid` / `-skipinvalid`; count invalid geometries before and after.
- Check MVT at tile boundaries for clipped polygons and missing buffers.
- Check attribute names/encodings after Shapefile → GeoPackage.
- Check MVT zoom limits and tile sizes (`MAX_SIZE`, `MAX_FEATURES`).

### 4.5 Common GDAL/PROJ pitfalls

| Pitfall | Symptom | Fix |
|---|---|---|
| EPSG:4326 axis order | Lat/lon swapped; tiles mirrored | Use authority order knowingly; set `OAMS_TRADITIONAL_GIS_ORDER` only if the code expects lon/lat |
| Missing CRS | `gdalwarp` treats data as if in target or refuses | Set `-s_srs`; fail ingest if CRS is empty |
| Assumed EPSG | A local grid labelled EPSG:4326 | Never infer CRS from file extension; require `.prj`/WKT/EPSG |
| Vertical CRS absent | DEM heights treated as ellipsoidal | Declare compound CRS; apply geoid grid explicitly |
| Geoid applied twice | 20–50 m offset after “fix” | Decide ellipsoidal vs orthometric once; record it |
| `gdaldem` without scale | Wrong slope/hillshade in degrees | Supply `-s`/`-xscale`/`-yscale`; GDAL 3.11 can infer some units |
| NoData not set | Black pits/spikes in DEM/tiles | Set NoData; fill with `gdal_fillnodata.py`; validate stats |
| `gdal2tiles` on Int16 | Elevation clamped to 0–255 | Rescale to Byte for imagery; use terrain tiler for DEM |
| `gdal2tiles` expected MBTiles | Directory of files, no SQLite | Use `gdal_translate -of MBTILES` or `pmtiles convert` |
| GDAL MVT/PMTiles max zoom > 22 | Driver error / no tiles | Cap at 22 or use Tippecanoe/Planetiler |
| PMTiles raster via GDAL | Driver rejects imagery | Use rio-pmtiles or `pmtiles convert` |
| COG edited in place | Layout broken / update rejected | Rebuild COG; do not edit in place |
| Shapefile field truncation | Two fields become identical | Rename before conversion; validate schema |
| KML projected CRS | Always written as EPSG:4326 | Reproject to 4326 for KML; keep projected master elsewhere |
| DXF coordinates assumed georeferenced | CAD drawing in local coordinates | Assign CRS/units manually; verify control points |

---

## 5. License and integration notes

### 5.1 License table (URL-backed)

| Component | SPDX / license | URL | Obligation / risk |
|---|---|---|---|
| GDAL | MIT | <https://github.com/OSGeo/gdal/blob/master/LICENSE.TXT> | Preserve copyright/license in redistributed binaries; optional deps can add obligations |
| PROJ | MIT | <https://github.com/OSGeo/PROJ/blob/master/COPYING> | Preserve notice; EPSG database terms may apply separately |
| PDAL | BSD-3-Clause | <https://github.com/PDAL/PDAL/blob/master/LICENSE.txt> | Attribution in source/binary redistribution; no endorsement |
| CesiumJS | Apache-2.0 | <https://github.com/CesiumGS/cesium/blob/main/LICENSE.md> | NOTICE, patent grant, attribution |
| cesium-terrain-builder | Apache-2.0 | <https://github.com/geo-data/cesium-terrain-builder/blob/master/LICENSE.md> | NOTICE; but unmaintained |
| tin-terrain | MIT | <https://github.com/heremaps/tin-terrain/blob/master/LICENSE> | Attribution; archived |
| quantized-mesh-encoder | MIT | <https://github.com/kylebarron/quantized-mesh-encoder/blob/master/LICENSE> | Attribution |
| pymartini / pydelatin | MIT | <https://github.com/kylebarron/pymartini/blob/master/LICENSE>, <https://github.com/kylebarron/pydelatin/blob/master/LICENSE> | Attribution |
| Tippecanoe | BSD-2-Clause | <https://github.com/felt/tippecanoe/blob/main/LICENSE.md> | Attribution |
| PMTiles reference impl | BSD-3-Clause | <https://github.com/protomaps/PMTiles/blob/main/LICENSE> | Attribution; spec public domain/CC0 where applicable |
| go-pmtiles | BSD-3-Clause | <https://github.com/protomaps/go-pmtiles/blob/main/LICENSE> | Attribution |
| rio-pmtiles | MIT | <https://pypi.org/project/rio-pmtiles/> | Attribution |
| OpenJPEG | BSD-2-Clause | <https://github.com/uclouvain/openjpeg/blob/master/LICENSE> | Attribution; patent caveat in license text |
| GEOS | LGPL-2.1 | <https://github.com/libgeos/geos/blob/main/COPYING> | Dynamic linking, relink rights, notice; legal review if statically linked |
| libkml | BSD-3-Clause | <https://github.com/libkml/libkml/blob/master/COPYING> | Attribution |
| tilemaker | WTFPL | <https://github.com/systemed/tilemaker/blob/master/LICENCE.txt> | Permissive but non-OSI; no warranty; not recommended for product dependency |
| ECW/JP2 SDK | Proprietary | <https://gdal.org/en/release-3.11/drivers/raster/jp2ecw.html> | Server/compression licenses from Hexagon; do not redistribute SDK |
| MrSID DSDK | Proprietary | <https://gdal.org/en/release-3.11/drivers/raster/mrsid.html> | License from Extensis; do not redistribute |
| Cesium ion | Proprietary service | <https://cesium.com/platform/cesium-ion/> | Account/terms; no self-host; excluded from design |

**Unverified:** the quantized-mesh specification repository has no explicit `LICENSE` file in the paths checked. Treat the spec text as **unverified for redistribution** until Cesium confirms terms; the encoder/library licenses above are separate. Verify before shipping a spec-derived document.

### 5.2 Integration mode

| Tool | Recommended mode | Why | Observable obligation |
|---|---|---|---|
| GDAL / PROJ | Backend container, CLI; optional Python bindings for orchestration | Heavy native deps, frequent version coupling; CLI isolates failures | Ship GDAL/PROJ licenses; expose tool version in job metadata |
| PDAL | Backend container, CLI; Python bindings only if needed | Ground classification is CPU/memory heavy; pipelines are JSON | Ship PDAL BSD-3 notice; record PDAL version in DEM provenance |
| Tippecanoe | Backend container, CLI | C++ build, large temp files; no stable library API | Ship BSD-2 notice; pin binary/image digest |
| `pmtiles` CLI | Backend container, CLI | Small Go binary; conversion/merge/serve | Ship BSD-3 notice |
| rio-pmtiles | Python worker / container | Rasterio + GDAL coupling | Ship MIT + Rasterio/GDAL licenses |
| quantized-mesh-encoder + pymartini/pydelatin | Embedded Python library in terrain worker | Small, pure-Python/Numpy; fast per tile | Ship MIT notices |
| CesiumJS | Frontend dependency (peer/consumer) | Rendering, not conversion | Apache-2.0 NOTICE; do not bundle Cesium ion assets |
| CTB / tin-terrain | Do **not** embed; reference only or fork | Stale/archived | If forked: Apache-2.0/MIT obligations + maintenance burden |

### 5.3 Observable obligations

1. **Attribution surface:** a “Third-Party Notices” file shipped with the backend image and the frontend bundle, listing GDAL, PROJ, PDAL, CesiumJS, Tippecanoe, PMTiles, OpenJPEG, GEOS, libkml.
2. **Version endpoint:** `/health` or job metadata returns GDAL, PROJ, PDAL, Tippecanoe, PMTiles versions. Conversion bugs are often version-specific.
3. **License gate at ingest:** reject ECW/MrSID unless a licensed conversion service is configured; never silently fall back to a lossy decoder.
4. **Source attribution:** preserve dataset attribution/license in output metadata; do not strip it during tiling.
5. **LGPL/GEOS:** if GDAL is linked statically into a closed-source binary, legal review is required; prefer dynamic linking in a container.
6. **No Cesium ion:** do not route terrain through Cesium ion; do not ship Cesium ion tokens/assets as part of the product.

---

## 6. Open questions / unverified

| Item | Status | Next step |
|---|---|---|
| CesiumJS `parentUrl` chaining in pinned version | **unverified** | Build a 2-layer fixture; test `CesiumTerrainProvider.fromUrl` |
| Quantized-mesh spec license | **unverified** (no LICENSE file found) | Ask Cesium/legal; do not redistribute spec text until confirmed |
| CTB quantized-mesh output quality/NoData | **unverified** at runtime | If used, run a known DEM and inspect seams/NoData |
| tin-terrain quantization/max zoom limits | **unverified** | Benchmark against own encoder; README is thin |
| PMTiles raster in GDAL | **verified negative**: GDAL PMTiles driver is vector-only | Use rio-pmtiles/`pmtiles convert` |
| `gdal2tiles` MBTiles output | **verified negative** | Use MBTiles driver or `pmtiles convert` |
| ECW/MrSID availability in base image | **unverified** (depends on build) | `gdalinfo --formats` in the pinned image; fail fast |
| Geoid grid availability in container | **unverified** | Ship/verify PROJ data (`projinfo --list-crs`/grid check); fail if required grid missing |
| Performance of per-tile Python meshing | **unverified** | Benchmark 1 km² at 0.5 m; scale with worker pool |
| `layer.json.bounds` use by Cesium | **verified spec says informational** | Do not depend on it |

---

## 7. Primary references

- GDAL COG driver: <https://gdal.org/en/release-3.11/drivers/raster/cog.html>
- GDAL `gdalwarp`: <https://gdal.org/en/release-3.11/programs/gdalwarp.html>
- GDAL `gdal2tiles`: <https://gdal.org/en/release-3.11/programs/gdal2tiles.html>
- GDAL `gdal_retile`: <https://gdal.org/en/release-3.11/programs/gdal_retile.html>
- GDAL `gdaladdo`: <https://gdal.org/en/release-3.11/programs/gdaladdo.html>
- GDAL `gdalbuildvrt`: <https://gdal.org/en/release-3.11/programs/gdalbuildvrt.html>
- GDAL `gdal_contour`: <https://gdal.org/en/release-3.11/programs/gdal_contour.html>
- GDAL `gdaldem`: <https://gdal.org/en/release-3.11/programs/gdaldem.html>
- GDAL MBTiles driver: <https://gdal.org/en/release-3.11/drivers/raster/mbtiles.html>
- GDAL MVT driver: <https://gdal.org/en/release-3.11/drivers/vector/mvt.html>
- GDAL PMTiles driver: <https://gdal.org/en/release-3.11/drivers/vector/pmtiles.html>
- GDAL OGR CRS tutorial (axis order, 3D heights): <https://gdal.org/en/release-3.11/tutorials/osr_api_tut.html>
- GDAL `ogr2ogr` (`-makevalid`, `-simplify`, `-skipinvalid`): <https://gdal.org/en/release-3.11/programs/ogr2ogr.html>
- PROJ geodetic transformations / vertical grids: <https://proj.org/en/stable/usage/transformation.html>
- PDAL `writers.gdal`: <https://pdal.io/en/stable/stages/writers.gdal.html>
- PDAL `filters.smrf`: <https://pdal.io/en/stable/stages/filters.smrf.html>
- PDAL `filters.pmf`: <https://pdal.io/en/stable/stages/filters.pmf.html>
- PDAL `filters.delaunay`: <https://pdal.io/en/stable/stages/filters.delaunay.html>
- Quantized mesh spec: <https://github.com/CesiumGS/quantized-mesh>
- Quantized mesh `layer.json` spec: <https://github.com/CesiumGS/quantized-mesh/blob/main/SPECIFICATION.md>
- Cesium `CesiumTerrainProvider`: <https://cesium.com/learn/cesiumjs/ref-doc/CesiumTerrainProvider.html>
- Cesium quantized-mesh height reference (staff answer): <https://community.cesium.com/t/what-geoid-is-used-for-japan-regional-terrain-in-cesium/36981>
- PMTiles docs / creation: <https://docs.protomaps.com/pmtiles/create>
- Tippecanoe: <https://github.com/felt/tippecanoe>
- CTB: <https://github.com/geo-data/cesium-terrain-builder>
- tin-terrain: <https://github.com/heremaps/tin-terrain>
- quantized-mesh-encoder: <https://github.com/kylebarron/quantized-mesh-encoder>
- OpenJPEG license: <https://github.com/uclouvain/openjpeg/blob/master/LICENSE>
- ECW/JP2 SDK licensing: <https://gdal.org/en/release-3.11/drivers/raster/jp2ecw.html>
- MrSID licensing: <https://gdal.org/en/release-3.11/drivers/raster/mrsid.html>
