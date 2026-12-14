# Dataset coverage

## Datasets used

| Dataset/Fixture | Format | What it exercises | Status |
|---|---|---|---|
| `pointclouds/lion_takanawa/cloud.js` | Potree 1.7 octree, RGBA + sphere-mapped normals | primary React/vanilla tests; measurements, clips, annotation, profile, attributes | PASS |
| Same cloud translated to x=500000 at runtime | georeferenced/offset cloud | node clip culling, screen depth range, large-coordinate precision | PASS |
| `lion_takanawa_las`, `lion_takanawa_laz` | LAS/LAZ | loader/decoder, format coverage | PASS (loader); GPS-time absent |
| `lion_takanawa.copc.laz`, EPT bin/laz/zst | COPC/EPT | loader routing, remote/worker decoding | PASS (loader); normals/extras dropped |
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
- No EPT/COPC schema with normals or extra dimensions is available, so those
  display modes cannot be verified end to end.
- No LAS/LAZ fixture carrying GPS time is uploaded; the declared-but-absent
  attribute is recorded as an open defect.
- No live Cesium viewer is installed in the browser fixture.
- Physical GPU rendering is unavailable on this VPS; software WebGL is used.

## Data integrity

Fixtures were not modified. The georeference test changes the loaded
`pointcloud.position.x` in memory only and performs no write to source data.
