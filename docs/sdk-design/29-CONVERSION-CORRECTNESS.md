# 29 — Conversion Correctness (P0)

Geospatial correctness outranks throughput. A fast conversion that moves a dataset 30 cm is a
product defect and a safety issue for survey/engineering customers.

## 1. Coordinate model

Every dataset carries:

| Item | Example | Why it matters |
|---|---|---|
| Horizontal CRS | `EPSG:25832` (ETRS89 / UTM 32N) | position |
| Vertical CRS/datum | `DHHN2016` (orthometric) vs ellipsoidal | height differs by geoid separation |
| Geoid model | EGM2008/GCG2016 grid | `h_ellipsoidal = H_orthometric + N` |
| Units | metres, degrees | 0.001 vs 1.0 scale errors |
| Axis order | easting,northing vs lat,lon | PROJ/EPSG authority order vs GIS display order |
| Dataset offset | local origin (e.g. 500 000, 5 400 000) | float precision |
| Quantization | LAS scale/offset | precision and round-trip |
| Bounds | in output CRS | validation and tiling |

Rules:
1. **Never infer CRS from coordinates or filenames.** If the source has none, the job requires an
   explicit declaration; georeferenced outputs are blocked until then.
2. **Never silently reproject.** `preserve` is the default; `reproject` requires a target and is
   recorded with the PROJ pipeline/grid versions.
3. **Never mix vertical datums.** A DEM in orthometric heights converted to quantized mesh without
   a geoid transform is wrong even if it "looks fine".
4. **Axis order is explicit.** Use authority-compliant transforms (`projinfo`, GDAL with
   `-s_srs`/`-t_srs`) and test a known point; do not hand-swap x/y.
5. **Offsets are recorded.** A floating origin is allowed for rendering; the manifest keeps the
   original coordinates and the applied offset/scale.

## 2. Precision

- LAS/LAZ scaled integers: `X = xi * scale_x + offset_x`. Keep the source scale/offset unless an
  explicit re-quantization is requested; report the resulting maximum error.
- `float32` relative precision ≈ 1.2 × 10⁻⁷:
  - at 500 000 m coordinate → ~0.06 m error;
  - at 5 000 000 m → ~0.6 m error;
  - at 10 000 000 m → ~1.2 m error.
- Therefore: keep double/scaled-int through conversion; quantize only at the final render format.
- Mesh/tiles quantization (Draco, 3D Tiles pnts, glTF) is lossy; record quantization bits and
  validate against control points.

## 3. Validation gates (must pass before publish)

| Gate | Method | Threshold (default) |
|---|---|---|
| CRS parse | `projinfo`/GDAL; compare `crs.output` | exact match |
| Bounds | recompute from output; compare to manifest | within 1 mm + CRS tolerance |
| Point count | source vs output | exact unless a filter or Potree Poisson sampling is declared |
| Control points | ≥ 5 known points spanning the dataset | horizontal ≤ 1 mm same-CRS, ≤ 1 cm reprojected; vertical ≤ 1 mm same-datum, ≤ 2 cm with geoid |
| Round-trip | source CRS → target → source | ≤ 1 mm horizontal, ≤ 1 mm vertical (same datum/grids) |
| Attribute sample | N random points | exact for integer attrs; relative 1e-6 for floats |
| Vertical alignment | DSM/DTM vs point sample | declared tolerance, typically ≤ 2 cm |
| Terrain alignment | quantized mesh vs DEM sample | ≤ 1 elevation quant step, same datum |
| Camera sync | known ECEF pose vs Cesium camera | pixel error ≤ 1 px at test viewport |
| Structure | hierarchy/tileset loads in headless viewer | no 404, no missing node |

The thresholds are defaults; a dataset may declare stricter ones. Failures block publication with
a machine-readable report.

## 4. Control-point method

1. Choose ≥ 5 points spread across the dataset (corners, centre, high/low).
2. Compute expected coordinates with an **independent** path: `projinfo`/`cs2cs` at a pinned PROJ
   version, or a second tool (pyproj) — not the same converter invocation.
3. Read the output coordinates (LAS header scale/offset + point record, or COG pixel geotransform,
   or tileset ECEF).
4. Compare per axis; report max/RMS.
5. Store the control points and results in the validation report; they become the regression
   fixture for that pipeline.

For same-CRS conversions, round-trip should be byte-equivalent within scale precision. For
reprojections, offer a round-trip source→target→source and report the residual; it must stay within
the thresholds above for the CRS pair.

## 5. Vertical datum and geoid

- Ellipsoidal height `h`; orthometric height `H`; geoid undulation `N`: `h = H + N`.
- EGM96/EGM2008/regional grids vary from about −105 m to +85 m globally; using the wrong datum can
  shift terrain by tens of metres.
- PROJ geoid grids must be available at the pinned version; record grid name/version and whether
  interpolation was applied.
- Cesium quantized mesh expects ellipsoidal heights relative to WGS84. A DEM in a national
  orthometric datum must be transformed, not copied.
- If the vertical CRS is unknown, mark height as "unspecified" and refuse terrain/3D Tiles output
  that requires ellipsoidal heights.

## 6. Floating origin and camera synchronization

- Rendering may use an offset origin to keep float32 precision. The offset must be applied
  consistently to point positions, camera, measurements, clip volumes and Cesium sync.
- Conversion must not bake a *different* origin than the one recorded in the manifest.
- Cesium sync test: place the viewer camera at a known pose, compute the expected ECEF/ENU
  position with PROJ, and compare against Cesium's camera; verify after loading a converted
  dataset (not only an empty scene). A shift in the dataset offset must move both Potree and
  Cesium equally, or the handoff is wrong.
- Check `boundingSphere`/`geometricError` consistency after offsetting; a wrong origin makes tiles
  disappear near the frustum edge.

## 7. Common failure modes (must be tested)

| Failure | Symptom | Guard |
|---|---|---|
| Missing CRS assumed WGS84 | dataset lands in the ocean | block, require CRS |
| Axis order swapped | mirrored/sheared dataset | control point + authority-compliant transform |
| Orthometric treated as ellipsoidal | terrain floats/sinks by geoid | vertical CRS required for terrain |
| Float32 at large coordinates | metre-scale jitter | keep double/scaled int until quantization |
| Re-quantized LAS | millimetre-to-centimetre loss | preserve scale/offset; report max error |
| PDAL writer defaults | `scale=0.01`, `offset=0` replaces source precision | always forward `scale,offset`; verify output header in validation |
| Wrong unit (feet vs metres) | 3.28× scale error | declare units; validate bounds |
| Reprojection grid missing | PROJ falls back silently or errors | pin grids; record versions; fail if missing |
| 3D Tiles placement wrong | model offset/rotated | explicit placement + control points |

## 8. Acceptance per pipeline

| Pipeline | Required evidence |
|---|---|
| LAS/LAZ → COPC/EPT/Potree | count, bounds, CRS, attribute sample, precision sample, viewer load |
| E57 → LAS/LAZ | scan count mapping, attribute sample, CRS policy, documented losses |
| GeoTIFF → COG | pixel value sample, geotransform/CRS, nodata, overviews |
| DEM → Quantized Mesh | control points, vertical datum, `layer.json`, Cesium load, edge continuity |
| Vector → GeoPackage/MVT | feature count, geometry validity, CRS, attribute mapping, tile sample |
| Mesh → glTF/3D Tiles | triangle/material counts, validator pass, tileset load, control placement |
| Project save/load round-trip (viewer) | existing V13 tests continue to pass |

## 9. Explicit non-claims

- No "lossless" claim for any conversion that changes LOD, tiling, quantization, CRS, vertical
  datum, LUT/classification meaning, or formats that cannot represent the source.
- No accuracy claim for a conversion whose source CRS was user-declared without evidence.
- No GPU/VRAM claim; correctness is CPU/data-level.
