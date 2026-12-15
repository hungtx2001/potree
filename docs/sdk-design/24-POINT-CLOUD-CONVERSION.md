# 24 — Point Cloud Conversion

Design target: every pipeline below is an adapter job with a manifest and validation report.
None of these commands run in the viewer's hot path; all run in CLI or backend jobs.

## 1. Source handling rules

- Detect format by magic bytes, not extension (`.las`/`.laz` share headers, `.e57` has an XML
  header, COPC is LAZ with a VLR, EPT is `ept.json` + hierarchy).
- Read the header first: point count, scale/offset, CRS (GeoTIFF keys/WKT), point format,
  extra bytes, VLRs. Reject truncated files and impossible counts.
- CRS policy: `preserve` by default. `reproject` requires an explicit target and is recorded.
  Missing CRS is a blocking error for georeferenced output; never infer.
- Never trust a declared point count without validating the file size against point size.

## 2. Pipelines

### LAS/LAZ → COPC (recommended for medium/large LAS)

```json
{
  "pipeline": [
    "input.laz",
    { "type": "filters.reprojection", "out_srs": "EPSG:32632" },
    {
      "type": "writers.copc",
      "filename": "output.copc.laz",
      "forward": "scale,offset,vlr"
    }
  ]
}
```

Notes:
- **PDAL assumes `scale = 0.01`, `offset = 0` if not forwarded.** Always forward the source
  scale/offset (or set `scale_x/y/z` and `offset_x/y/z` explicitly) and verify the written
  header; otherwise a 1 cm grid silently replaces the source precision.
- `writers.copc` is **not** streamable: it holds/grids points before writing. For very large
  inputs use a streamable path (Untwine → COPC, GPL-3, subprocess/container only) or Entwine →
  EPT (LGPL-2.1).
- Preserve GPS time, RGB, intensity, classification, return number, normals and extra bytes.
- COPC requires LAZ and LAS PDRF 6/7/8; LAS 1.0–1.3 formats 0–5 must be migrated.
- Verify `laszip`/`laz-perf` availability in the PDAL build.

### LAS/LAZ → EPT

Use Entwine (`entwine build -i input.laz -o ept/`). PDAL has no EPT writer. Untwine's primary
output is COPC (EPT output unconfirmed), and it is GPL-3.0 — external process/container only.
- EPT schema must be checked after build: attribute names/types, bounds, `srs`.
- Modern names (`classification`, `intensity`, `return number`, `NormalX/Y/Z`) must be
  normalized consistently with the VisoraQ attribute mapping in `src/core/loader/attributeMapping.ts`.

### LAS/LAZ → Potree (legacy / 2.0)

Use PotreeConverter (pin the exact commit; flags are indicative pending the pinned release):
```
PotreeConverter input.laz -o out/
```
- The output layout depends on the converter version (`cloud.js` vs `metadata.json`). Record
  which one the manifest points at.
- Verify that classification, intensity, RGB, GPS time and normals survive, and that the
  hierarchy depth matches the point density.

### E57 → LAS/LAZ

```
pdal translate scan.e57 scan.las
```
(requires a PDAL build with the E57 plugin and libE57Format)
- Multiple scans become multiple point records; scan/pose semantics are lost unless the
  pipeline writes per-scan attributes. Record this loss in the manifest.
- E57 images and spherical geometry are not representable in LAS; extract images separately
  if the product needs them.
- PDAL's E57 writer is not assumed; if absent, LAS/LAZ is the only target.

### PLY / PCD / XYZ / PTS → LAS/LAZ

```
pdal translate input.ply output.las
pdal translate input.pcd output.las
```
- Text formats lose precision before conversion; record the parse precision.
- No CRS in the source → require user-declared CRS or mark output as non-georeferenced.
- Map arbitrary fields to LAS standard dimensions or extra bytes; never drop silently.

### COPC / EPT / Potree → LAS/LAZ export

- COPC: PDAL reader can stream chunks to a LAS/LAZ writer.
- EPT: `readers.ept` + `writers.las`, filtered as needed.
- Potree: no first-class reverse converter. Options: custom exporter reading octree nodes
  (decompress per-node binary) or re-convert from the original source if available. Until a
  tested exporter exists, mark as **unsupported** rather than claiming round-trip.
- Subsets: apply `filters.crop`/`filters.range` before writing; record the filter as a
  `loss: subset` entry, never as the full dataset.

### → 3D Tiles (point cloud)

- py3dtiles (LAS/LAZ input, in-memory tiling; large-scale behavior unverified) or
  3d-tiles-tools (no LAS/LAZ ingestion); both need explicit georeferencing (ECEF placement).
- Output is `pnts` with quantized positions; precision is limited by tile quantization.
- `pnts` carries POSITION, RGB/RGBA, NORMAL and BATCH_ID only. GPS time, intensity and
  classification are dropped unless encoded in a batch table (per-tile, not per-point) — record
  this loss explicitly.
- This is not a replacement for COPC/EPT in VisoraQ; it is for Cesium/map delivery.

## 3. Attribute preservation matrix

| Attribute | LAS | LAZ | COPC | EPT | Potree | 3D Tiles |
|---|---|---|---|---|---|---|
| XYZ | yes | yes | yes | yes | yes | quantized |
| Intensity | yes | yes | yes | yes | yes | optional |
| RGB | yes | yes | yes | yes | yes | optional |
| Classification | yes | yes | yes | yes | yes | optional |
| Return number / count | yes | yes | yes | yes | yes | optional |
| GPS time | yes | yes | yes | yes | yes | optional |
| Normals | extra bytes/format | same | same | schema-dependent | attribute | no |
| Extra bytes | yes | yes | yes | partial | partial | no |
| Source point order | yes | yes | no | no | no | no |

## 4. Precision and scale

- Always carry source `scale`/`offset`. A conversion that adds a floating-origin offset must
  record both the offset and the original coordinates in the manifest.
- Do not re-quantize to a coarser scale without an explicit option; re-quantization is a
  measurable precision loss, reported in validation (max error per axis).
- At UTM/georeferenced coordinates (e.g. 500 000 m easting), float32 positions lose
  centimetres; keep double/las scaled-int through the pipeline and only quantize at the final
  render format.

## 5. Validation gates

Run after every point-cloud conversion:
1. Point count: source vs output (allow explicit filter counts). Potree 2.0 applies Poisson-disk
   sampling by default (`-m poisson`), so counts and point identity legitimately change; for
   Potree output validate bounds/CRS/attribute distributions instead of exact counts. Exact
   counts apply to 1:1 pipelines (LAS→COPC/EPT, COPC/EPT→LAS).
2. Bounds: output bounds inside source bounds + tolerance; report the delta.
3. CRS: output SRS equals the requested SRS; metadata present.
4. Attributes: for each preserved attribute, sample N points and compare values; record
   dropped attributes.
5. Precision: recompute a sample of coordinates from scaled ints and compare to source.
6. Structure: for COPC/EPT/Potree, hierarchy loads and the first LOD renders in the viewer.
7. Checksums: streamed SHA-256 of the output; source checksum recorded.

## 6. Scale and environment

| Dataset size | Environment | Notes |
|---|---|---|
| < 5 M points | browser/WASM preview possible | no tiling; quick attribute/format inspection |
| 5–100 M | CLI or backend | COPC/EPT/Potree conversion; RAM depends on tool |
| 100 M–1 B+ | backend, out-of-core | Entwine/PotreeConverter or Untwine (GPL) for COPC; PDAL `writers.copc` buffers before writing; disk-bound, monitor temp space |
| Multi-TB | sharded jobs | split by tile/bounds; manifest per shard + merged manifest |

Streaming/out-of-core is mandatory above the browser tier; never load the full dataset into
memory for tiling.

## 7. Open issues

- Potree → LAS export has no vetted tool; treat as unsupported until an exporter passes the
  validation gates.
- E57 multi-scan/pose and image semantics need a product decision (separate assets vs loss).
- LAS 1.4 point formats 6–10 are not decoded by the current viewer worker (1.0–1.2 formats
  0–3); conversion may still produce them, but the viewer path must be verified before
  advertising support.
