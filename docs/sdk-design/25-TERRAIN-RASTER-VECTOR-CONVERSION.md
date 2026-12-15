# 25 — Terrain, Raster & Vector Conversion

All commands are adapter designs, not tested production code. Pin tool versions/digests and record
them in the manifest.

## 1. Raster

### 1.1 GeoTIFF → COG

```
gdal_translate -of COG \
  -co COMPRESS=DEFLATE -co PREDICTOR=2 -co BLOCKSIZE=512 \
  -co OVERVIEWS=AUTO -co BIGTIFF=IF_SAFER \
  input.tif output.cog.tif
```

- COG is a layout (tiling + overviews + header ordering), not a new codec; pixel values are
  preserved.
- Keep `nodata`, band count, color interpretation, and geotransform. Do not let a default
  `-a_nodata` overwrite an existing mask.
- COG enables HTTP range reads; verify with a range request in the browser fixture.

> Note: GDAL's PMTiles driver is **vector-only**. Raster → PMTiles goes through MBTiles
> (`pmtiles convert`) or a raster-specific tool (e.g. rio-pmtiles); do not expect
> `gdal_translate -of PMTILES` for imagery.

### 1.2 Raster → XYZ/TMS tiles

```
gdal2tiles.py --profile=mercator --xyz --zoom=0-20 --resampling=bilinear \
  --processes=4 input.tif tiles/
```

- `gdal2tiles` is Web-Mercator/geodetic/raster-profile oriented; for a non-Mercator product choose
  the geodetic profile or keep a COG and reproject at read time.
- Input is clamped to Byte for standard tile output; never feed Int16/float DEM data directly.
  Convert DEMs with an explicit scale/offset, or keep them as COG/terrain rather than imagery tiles.
- Reprojection is an explicit operation (`-s_srs`/`-t_srs` or pre-warp with `gdalwarp`); record
  source and target CRS.
- Nodata: use `--srcnodata`/`--dstnodata` and verify alpha/mask behavior; a transparent tile is
  not the same as a missing tile.
- Resampling (`near` for categorical/classification, `bilinear`/`cubic` for continuous) is a
  quality decision and must be recorded.

### 1.3 Raster → MBTiles / PMTiles

```
gdal_translate -of MBTiles input.tif out.mbtiles
gdaladdo -r average out.mbtiles 2 4 8 16
pmtiles convert out.mbtiles out.pmtiles
```

- MBTiles is SQLite; verify the tiling scheme metadata.
- PMTiles is a single-file archive with range reads; reference tooling BSD-3, spec CC0.
- For vector data, MBTiles/PMTiles carry MVT tiles instead of raster.

### 1.4 Reprojection, mosaicking, clipping, overviews

| Operation | Tool | Correctness note |
|---|---|---|
| Reprojection | `gdalwarp -t_srs` | resampling + extent change; may introduce nodata edges |
| Mosaicking | `gdalbuildvrt` + `gdal_translate`/`gdalwarp` | band/color interpretation must match; nodata policy explicit |
| Clipping | `gdalwarp -cutline` / `-te` | preserve CRS; clip is a loss (coverage) |
| Overviews | `gdaladdo -r <kernel>` | resampling choice affects classification rasters |
| Multiband | `-b` selection or keep all | never silently drop bands |
| Nodata | `-srcnodata`/`-dstnodata` + mask | distinguish 0 from nodata |

### 1.5 Compression and codecs

- DEFLATE/ZSTD/LZW/JPEG are safe defaults in GDAL.
- JPEG2000 via OpenJPEG (BSD-2) is redistributable; ECW/MrSID are proprietary and require
  licensed drivers — do not ship them.
- JPEG-in-TIFF only for 8-bit 3-band; use DEFLATE/ZSTD otherwise.

## 2. Terrain

### 2.1 DEM/DSM/DTM inputs

- All are GeoTIFF rasters; the difference is semantic. Record the role in the manifest
  (`terrain.role: dem|dsm|dtm`), never infer it from the filename.
- Vertical datum is critical: a DEM may be ellipsoidal or orthometric. Conversion to quantized
  mesh (Cesium) expects ellipsoidal heights. Apply a PROJ geoid transform when needed and record
  the operation + grid file/version.

### 2.2 DEM → Quantized Mesh (CesiumJS, self-hosted)

**GDAL has no quantized-mesh writer.** The recommended path is an owned tiler:
`gdalwarp` to EPSG:4326 → 65×65 (or 33×33) tile mesher (`pymartini`/`pydelatin`) →
`quantized-mesh-encoder` → `layer.json`. This is a small, active, permissively licensed stack
(MIT) and avoids dependency on stale tools.

Legacy/reference tools:
- cesium-terrain-builder (Apache-2.0): last commit 2018, effectively unmaintained; first band only,
  does not handle NoData. Reference only.
- tin-terrain (MIT): archived/no longer maintained (last commit 2023); reference/benchmark only.

```
# indicative; own tiler, not a shipped tool
gdalwarp -t_srs EPSG:4326 -r cubic input_dem.tif dem_4326.tif
# tile + mesh + encode (adapter-specific)
```

- Output must include `layer.json`: tiling scheme, `format: quantized-mesh-1.0`, bounds,
  available zoom levels, `extensions` (normals/water mask/octree), and `parentUrl` for the global
  fallback layer.
- If only regional coverage exists, provide a global fallback layer (low-resolution or ellipsoid
  tiles) and declare it; Cesium should not 404 outside the region.
- Multi-resolution: build levels from the same source with consistent vertical datum; do not mix
  sources at different levels without recording it.
- tin-terrain is an alternative encoder; verify its output metadata and edge handling.

### 2.3 DEM → heightmap

```
gdal_translate -of PNG -ot UInt16 -scale <min> <max> 0 65535 input.tif out.png
```

- Lossy by definition; store `heightScale`/`heightOffset` and unit in the manifest.
- Heightmaps have no CRS; they are only usable with an explicit placement.

### 2.4 Point cloud → DSM / DTM

- DSM: PDAL `writers.gdal` with `output_type=max` (or `mean`) over all points.
- DTM: filter ground first (classification 2 / ground filter), then rasterize. The ground filter
  and classification source must be recorded; this is analytical processing, not conversion.
- Resolution, radius, and fill strategy materially change the surface; record all options.

### 2.5 Point cloud → TIN

- PDAL/Open3D-based TIN generation (adapter-specific); simplification/decimation must be explicit.
- TIN is a derived surface, not a lossless representation of the point cloud.

### 2.6 DEM derivatives

| Product | Tool | Note |
|---|---|---|
| Contours | `gdal_contour` | interval and CRS recorded; smoothing is optional and lossy |
| Hillshade | `gdaldem hillshade` | azimuth/altitude/vertical exaggeration recorded |
| Slope/aspect | `gdaldem slope/aspect` | unit (degrees/percent) and scale recorded |

## 3. Vector

### 3.1 Format conversion

```
ogr2ogr -f GPKG out.gpkg in.shp -t_srs EPSG:25832 -lco GEOMETRY_NAME=geom
ogr2ogr -f GeoJSON out.geojson in.gpkg -t_srs EPSG:4326
ogr2ogr -f "ESRI Shapefile" out.shp in.gpkg
```

- GeoJSON is WGS84-only per RFC 7946; reprojecting to another CRS and writing GeoJSON loses the
  CRS declaration. Keep the source CRS in the manifest and warn.
- Shapefile: field names truncate to 10 chars, no nulls, 2 GB limit, one geometry type per file;
  report these as losses.
- GeoPackage is the preferred lossless container for vector.
- KML/KMZ: WGS84; KMZ is a zip → safe extraction (size/entry/path limits) before conversion.
- CSV: coordinates require explicit X/Y (and optionally Z) column mapping and an explicit CRS;
  never infer.
- DXF: CAD semantics (blocks, layers, units) do not map cleanly to GIS; treat as lossy, and resolve
  the GDAL DXF driver license before shipping a build that includes it.

### 3.2 Vector → MVT / PMTiles

```
tippecanoe -o out.mbtiles -zg --drop-densest-as-needed --simplification=10 in.geojson
pmtiles convert out.mbtiles out.pmtiles
```

- MVT is Web-Mercator tile space; source CRS must be transformed before tiling.
- Simplification and feature dropping are lossy and must be recorded (`loss: simplification`,
  `loss: dropped_features`).
- Attributes are limited by tile size; large text fields are truncated by the tool or must be
  split into a sidecar table.
- Topology is not preserved across tiles; do not claim topological integrity.

### 3.3 Validation

- Geometry validity: `ogr2ogr -makevalid` (GEOS) for invalid polygons; record repairs.
- Attribute mapping: explicit column map; no silent renames.
- Spatial index: GeoPackage R-tree; verify it exists after write.
- CRS: parse output with `gdalsrsinfo`/`projinfo` and compare to the requested transform.
- Counts: feature count and per-layer counts before/after.

## 4. Do not assume

1. That a GeoTIFF has a CRS or nodata — check tags.
2. That DEM heights are ellipsoidal — check vertical CRS; Cesium expects ellipsoidal.
3. That `gdal2tiles` supports every projection — it has specific profiles.
4. That MVT can carry arbitrary attributes/topology — it cannot.
5. That Shapefile→GeoJSON→Shapefile is lossless — field names, nulls, CRS, encoding all change.
6. That quantized-mesh levels can be mixed from different sources — vertical/horizontal mismatches
   show as cracks or offsets.
7. That a raster alpha channel equals nodata — they are different semantics.
