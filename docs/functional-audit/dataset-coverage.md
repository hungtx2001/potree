# Dataset coverage

## Datasets used

| Dataset/Fixture | Format | What it exercises | Status |
|---|---|---|---|
| `pointclouds/lion_takanawa/cloud.js` | Potree 1.7 octree, RGBA + sphere-mapped normals | primary React/vanilla tests; measurements, clips, annotation, profile, attributes | PASS |
| Same cloud translated to x=500000 at runtime | georeferenced/offset cloud | node clip culling, screen depth range, large-coordinate precision | PASS |
| `lion_takanawa_las`, `lion_takanawa_laz` | LAS/LAZ | loader/decoder, format coverage, GPS record decode | PASS (loader); in-repo GPS values are zero |
| `lion_takanawa.copc.laz`, EPT bin/laz/zst | COPC/EPT | loader routing, worker decoding, EPT extras upload, schema/header attribute tables | PASS (extras); no EPT/COPC tile with actual normals |
| `lion_takanawa_normals` | Potree normals fixture | normals rendering path | PASS |
| `vol_total` | Potree octree | loader/format coverage | PASS |
| Synthetic coordinates | none (THREE vectors) | 3-4-5 distance, area, angle, height, circle, azimuth, 500k offsets, degenerate inputs | PASS |
| Empty scene (`ui.html?blank=1`) | no cloud | all toolbar controls, finite camera, no crash | PASS |
| Project JSON5 drop | project file | drag/drop crash regression | PASS (no ReferenceError) |
| npm tarball consumer | built package | Node/TS/Vite vanilla + React mount | PASS |

## Unsupported / missing data

- No point cloud with modern lowercase `classification`/`intensity`/`return
  number` metadata fixture is mounted in the browser; normalization is covered by
  a unit test using the parser, and the toolbar guard unit tests both casings.
- No cloud without a colour attribute is used in the browser; initial-attribute
  fallback and missing-attribute gating are source/unit checked.
- EPT/COPC schema/header mapping for `NormalX/Y/Z` is unit-tested, and EPT
  extras render in the browser; no EPT/COPC point tile with actual normal
  values is vendored, so decoded normal XYZ remains unproven (R13 PARTIAL).
- LAS/LAZ GPS record decode and EPT float64 normalization are tested with known
  values; the in-repo LAS/LAZ payloads store zero GPS times, so a non-zero
  source dataset is not exercised in the browser.
- Cesium 1.127 is not vendored; N09 runs when `/tmp/cesiumpkg` is provisioned
  and skips with an explicit message otherwise.
- Physical GPU rendering is unavailable on this VPS; software WebGL is used.

## Data integrity

Fixtures were not modified. The georeference test changes the loaded
`pointcloud.position.x` in memory only and performs no write to source data.
