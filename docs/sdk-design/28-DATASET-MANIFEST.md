# 28 — Dataset Manifest

One immutable `manifest.json` per published dataset. It is the only contract between the
conversion pipeline, storage, the Unified Layer Manager, and the viewer. Users never edit it by
hand after conversion.

## 1. Schema v1 (fields)

| Field | Type | Required | Notes |
|---|---|---|---|
| `schemaVersion` | `"1.0"` | yes | MAJOR.MINOR; readers reject unknown MAJOR, ignore unknown MINOR fields |
| `id` | ULID string | yes | dataset id; stable, also the storage key |
| `createdAt` | ISO-8601 UTC | yes | publish time |
| `format` | string | yes | `potree2`, `potree1`, `copc`, `ept`, `3dtiles`, `terrain`, `cog`, `pmtiles`, `glb`, … |
| `source` | object | yes | `format`, `uri`, `bytes`, `sha256`; optional `pointCount`, `attribution`, `license` |
| `crs` | object | conditional | `source`, `output`, `verticalDatum`, `verticalUnit`, `transform` (PROJ string), `axisOrder` |
| `bounds` | object | yes | in output CRS: `crs`, `min[3]`, `max[3]`, optional `spherical` for ECEF |
| `quantization` | object | conditional | `offset[3]`, `scale[3]`, `unit` for quantized point clouds |
| `pointCount` | integer | conditional | exact for point clouds |
| `featureCount` | integer | conditional | vector layers |
| `attributes` | array | conditional | `{name, type, components?, scale?}` physical layout |
| `resolution` | number | optional | ground sample distance / point spacing, metres |
| `lod` | object | conditional | `scheme`, `levels`, `nodeType`, `hierarchy`, `pointBudgetRecommended` |
| `assets` | array | yes | `{path, type, bytes, sha256}`; relative to `storage.base` |
| `converter` | object | yes | `name`, `version`, `image?`, `parameters` |
| `validation` | object | yes | `ok`, `checkedAt`, `checks[]`, `warnings[]` |
| `provenance` | object | yes | `jobId`, `sourceSha256`, `convertedAt`, `pipeline[]`, attribution/license |
| `storage` | object | yes | `base`, `mode: relative|absolute`, optional `publicBaseUrl` |
| `loss` | array | optional | `{class, detail}` from `22-FORMAT-COMPATIBILITY-MATRIX.md` |
| `terrain` | object | conditional | `role`, `tilingScheme`, `layerJson`, `verticalDatum` |
| `extensions` | object | optional | namespaced vendor extensions; ignored by other readers |

Rules:
- No absolute host paths, no credentials, no signed URLs in the manifest.
- `validation.ok=false` datasets are never registered.
- Geometries/units: lengths in metres; angles in degrees unless the field says otherwise.
- `bounds` are in the **output** CRS; `crs.source` and the transform preserve audit information.

## 2. Example

```json
{
  "schemaVersion": "1.0",
  "id": "01J9Z6Q2Y8W3R5T7K9M1N3P5Q7",
  "createdAt": "2026-12-15T10:32:11Z",
  "format": "copc",
  "source": {
    "format": "laz",
    "uri": "uploads/01J9Z6Q2Y8W3R5T7K9M1N3P5Q7/source.laz",
    "bytes": 184320144,
    "sha256": "9f2c…",
    "attribution": "© 2026 Example Survey GmbH",
    "license": "CC-BY-4.0"
  },
  "crs": {
    "source": "EPSG:25832",
    "output": "EPSG:25832",
    "verticalDatum": "DHHN2016",
    "verticalUnit": "m",
    "axisOrder": "easting,northing,up"
  },
  "bounds": {
    "crs": "EPSG:25832",
    "min": [412345.12, 5432109.87, 112.4],
    "max": [412987.65, 5432890.11, 348.9]
  },
  "quantization": { "offset": [412345.12, 5432109.87, 112.4], "scale": [0.001, 0.001, 0.001], "unit": "m" },
  "pointCount": 48213477,
  "attributes": [
    { "name": "position", "type": "int32", "components": 3 },
    { "name": "intensity", "type": "uint16" },
    { "name": "classification", "type": "uint8" },
    { "name": "gpsTime", "type": "float64" }
  ],
  "resolution": 0.012,
  "lod": { "scheme": "octree", "levels": 14, "nodeType": "copc", "hierarchy": "copc.laz" },
  "assets": [
    { "path": "copc.laz", "type": "points", "bytes": 723468288, "sha256": "a13b…" },
    { "path": "preview.png", "type": "preview", "bytes": 84211, "sha256": "77e0…" }
  ],
  "converter": {
    "name": "pdal",
    "version": "2.9.0",
    "image": "visoraq/pdal@sha256:…",
    "parameters": { "writer": "writers.copc", "forward": "all" }
  },
  "validation": {
    "ok": true,
    "checkedAt": "2026-12-15T10:32:11Z",
    "checks": ["schema", "assets", "sha256", "point-count", "bounds", "crs", "sample-load"],
    "warnings": []
  },
  "provenance": {
    "jobId": "01J9Z6Q2Y8W3R5T7K9M1N3P5Q7",
    "sourceSha256": "9f2c…",
    "convertedAt": "2026-12-15T10:31:58Z",
    "pipeline": ["laz→copc"]
  },
  "storage": { "base": "datasets/01J9Z6Q2Y8W3R5T7K9M1N3P5Q7/", "mode": "relative" }
}
```

## 3. Checksums and integrity

- Source: streamed SHA-256 at upload and again at job start (detect staging corruption).
- Output: streamed SHA-256 per asset before publish; store in `assets[].sha256`.
- Dataset digest: SHA-256 over a canonical sorted list of `path\0sha256\n`; not the hash of a
  tar/zip (archives add metadata and non-determinism).
- Re-verify asset hashes at registration; on read, trust filesystem/TLS. For S3, do not rely on
  multipart ETags as content digests.
- `bytes` and `sha256` must match; a missing asset fails validation.

## 4. Storage backends

| Backend | `storage.base` | Publish |
|---|---|---|
| Local FS | `datasets/<id>/` | atomic rename, manifest last |
| HTTP static | relative path or absolute public base | immutable directory per id |
| S3-compatible | key prefix `datasets/<id>/` | upload temp prefix, copy/rename, manifest last; presign at read |
| Remote provider | absolute URL + `mode: absolute` | read-only manifest; hash verification before use |

Viewer/SDK resolves assets as `new URL(asset.path, storage.base)`; no host-specific path is ever
stored.

## 5. Layer Manager registration

The manager consumes the manifest and stores an index row:
`{id, format, bounds, crs, pointCount, manifestUrl, createdAt, attribution, license}`.

- Registration validates the manifest and asset hashes, then inserts.
- The viewer loads through the index; it never parses converter-specific metadata.
- Deleting a dataset is an index operation plus storage cleanup; manifests are immutable and may be
  archived for audit.

## 6. Versioning

- MINOR: additive optional fields; old readers ignore them.
- MAJOR: breaking; include a migration function and keep old manifests readable for at least one
  major SDK cycle.
- Converter-specific metadata belongs in `extensions` or in the format's own files
  (`metadata.json`, `ept.json`, `layer.json`), referenced by `assets`.

## 7. Open questions

1. Whether to sign manifests (Ed25519) for provenance in hostile storage.
2. Whether `attributes` should include semantic mapping (classification scheme, normal space) or a
   separate `attributeSemantics` block.
3. Whether multi-file catalogs are needed for multi-cloud/scene datasets.
4. Whether dataset digest should be part of the layer id or a sibling field.
