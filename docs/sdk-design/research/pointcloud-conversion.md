# Point-Cloud Conversion Landscape

Research for the VisoraQ data-pipeline design. **Design phase only.** No production code was
changed. Versions and maintenance state verified 2026-12-15 against upstream repositories,
raw `LICENSE` files, and package registries. License SPDX identifiers come from the raw license
text where a registry assertion was absent or ambiguous; GitHub API `license.spdx_id` was
cross-checked before the API rate limit was exhausted.

Scope of the decision: the SDK is BSD-2-Clause (`LICENSE`), shipped as npm + workers. Anything
copyleft is therefore a distribution problem, not a coding preference.

## 1. Tool matrix

| Tool | Version (evidence) | License (evidence) | Maintained | Input | Output | Interface | Streaming / out-of-core | Windows | Linux |
|---|---|---|---|---|---|---|---|---|---|
| PotreeConverter 2.x (`develop`, tag 2.1.5) | 2.1.5 ([tags](https://github.com/potree/PotreeConverter/tags)) | BSD-2-Clause ([LICENSE](https://github.com/potree/PotreeConverter/blob/develop/LICENSE)) | yes, pushed 2026-11-02 ([repo](https://github.com/potree/PotreeConverter)) | LAS/LAZ only (LasLoader module; no EPT/PLY) | Potree 2.0: `metadata.json`, `hierarchy.bin`, `octree.bin` | CLI (C++), static native | yes: chunk/merge/index phases, `--chunkdir`, `--compress-chunks`; out-of-core method published ([paper](https://www.cg.tuwien.ac.at/research/publications/2020/SCHUETZ-2020-MPC/)) | prebuilt binaries ([README](https://github.com/potree/PotreeConverter/blob/develop/README.md)) | source build (CMake 3.16+) |
| PDAL | 2.10.2 ([tags](https://github.com/PDAL/PDAL/tags)) | BSD-3-Clause ([LICENSE.txt](https://github.com/PDAL/PDAL/blob/master/LICENSE.txt)) | yes, pushed 2026-12-14 | LAS/LAZ, COPC, EPT, E57 (plugin), PLY, PCD, PTS, text, OBJ, GDAL, + others ([readers list](https://pdal.io/en/stable/stages/readers.html)) | LAS/LAZ, COPC, E57 (plugin), PLY, PCD, text, glTF; **no EPT writer**, no Potree writer ([writers list](https://pdal.io/en/stable/stages/writers.html)) | CLI (`pdal translate`, pipelines), C++ lib, Python | readers LAS/COPC/EPT/E57 are streamable ([readers.copc](https://pdal.io/en/latest/stages/readers.copc.html)); `writers.copc` is **not** streamable (grids all points before writing) | conda-forge packages for Windows/macOS/Linux ([quickstart](https://github.com/PDAL/PDAL/blob/master/doc/quickstart.md)) | same |
| Entwine | 3.2.1 ([tags](https://github.com/connormanning/entwine/tags)) | LGPL-2.1 ([LICENSE](https://github.com/connormanning/entwine/blob/master/LICENSE), "GNU Lesser General Public License Version 2.1") | yes, pushed 2026-11-16 | anything PDAL-readable ([readme](https://github.com/connormanning/entwine/blob/master/readme.md)) | EPT; `entwine convert` produces a 3D Tiles tileset from EPT ([docs](https://entwine.io/en/latest/configuration.html)) | CLI, Docker, conda | vendor claim: "designed to conquer datasets of hundreds of billions of points", "completely lossless" builds ([readme](https://github.com/connormanning/entwine/blob/master/readme.md)); incremental/remote I/O via S3/Dropbox | CI badge for Windows ([readme](https://github.com/connormanning/entwine/blob/master/readme.md)) | yes |
| Untwine | 1.5.1 ([CMakeLists](https://github.com/hobuinc/untwine/blob/main/CMakeLists.txt)) | **GPL-3.0** ([LICENSE](https://github.com/hobuinc/untwine/blob/main/LICENSE)) | yes, pushed 2026-12-03 | PDAL-readable ([README](https://github.com/hobuinc/untwine/blob/main/README.md)) | COPC; README also references `ept.json` stats, EPT output path not confirmed | CLI (C++), links PDAL 2.6+ | yes: staging buffers spilled to temp files, memory scales with threads (`--buffer_size`, `--buffer_count`, `--temp_dir`) ([README](https://github.com/hobuinc/untwine/blob/main/README.md)) | CMake `windows/`, `mingw/` dirs; conda-forge; native Windows build unverified | yes |
| LASzip | 3.5.0 ([tags](https://github.com/LASzip/LASzip/tags)) | Apache-2.0 ([COPYING.txt](https://github.com/LASzip/LASzip/blob/master/COPYING.txt)) | yes, pushed 2026-12-07 | LAS (and LAZ) | LAZ (and LAS) | CLI `laszip`, C++ lib | per-chunk arithmetic coding; streaming compress/decompress | yes (CMake) | yes |
| laz-perf | C++ 3.4.0 ([CMakeLists](https://github.com/hobuinc/laz-perf/blob/master/CMakeLists.txt)); npm WASM 0.0.7 ([registry](https://registry.npmjs.org/laz-perf/latest)) | Apache-2.0 ([COPYING](https://github.com/hobuinc/laz-perf/blob/master/COPYING)) | yes, pushed 2026-12-06; npm build is old | LAZ (and LAS file reader) | LAZ | C++ lib, WASM (Emscripten) ([README](https://github.com/hobuinc/laz-perf/blob/master/README.md)) | chunk-level decode; no whole-file out-of-core pipeline | yes (CMake) | yes |
| Open3D | 0.20.0 ([PyPI](https://pypi.org/pypi/open3d/json)) | MIT ([LICENSE](https://github.com/isl-org/Open3D/blob/main/LICENSE)) | yes, pushed 2026-12-13 | PLY, PCD, XYZ/XYZN/XYZRGB, PTS ([docs](https://www.open3d.org/docs/) — format list marked **unverified**; the rendered IO page is JS-only), no LAS/LAZ/E57 IO found | PLY, PCD, XYZ | Python/C++ lib | in-memory only | pip wheels | pip wheels |
| py3dtiles | 12.1.1 ([pyproject](https://gitlab.com/py3dtiles/py3dtiles/-/raw/main/pyproject.toml)) | Apache-2.0 ([LICENSE](https://gitlab.com/py3dtiles/py3dtiles/-/raw/main/LICENSE)) | yes, pushed 2026-10-14 | LAS/LAZ, XYZ, PLY, WKB ([README](https://gitlab.com/py3dtiles/py3dtiles/-/raw/main/README.rst)) | 3D Tiles `tileset.json` + `pnts`/`b3dm` | CLI + Python lib | in-memory tiling; multiprocessing/numba deps; large-scale streaming behaviour **unverified** | pure Python + numba wheel (unverified) | yes |
| 3d-tiles-tools | 0.5.4 ([npm](https://registry.npmjs.org/3d-tiles-tools/latest)) | Apache-2.0 ([registry metadata](https://registry.npmjs.org/3d-tiles-tools/latest); GitHub `license.spdx_id` = Apache-2.0) | yes, pushed 2026-12-10 | 3D Tiles tilesets, GLB, b3dm/i3dm/pnts; **no LAS/LAZ ingestion** | tilesets, glTF, b3dm/i3dm, gzipped tilesets | Node.js CLI + JS API ([README](https://github.com/CesiumGS/3d-tiles-tools/blob/main/README.md)) | tile-at-a-time; not a point-cloud tiler | Node.js | Node.js |
| laspy | 2.7.0 ([PyPI](https://pypi.org/pypi/laspy/json)) | BSD-2-Clause (raw [LICENSE.txt](https://github.com/laspy/laspy/blob/master/LICENSE.txt); PyPI `license_expression` BSD-2-Clause) | yes, pushed 2026-05-30 | LAS/LAZ 1.0–1.4 | LAS/LAZ | Python lib | chunked reading (`laspy.open`), per-chunk memory only | pure Python (LAZ backend wheel needed; exact extra name **unverified**) | yes |
| libE57Format | 3.5.0 ([tags](https://github.com/asmaloney/libE57Format/tags)) | BSL-1.0 ([API](https://api.github.com/repos/asmaloney/libE57Format)) | yes, pushed 2026-12-10 | E57 | E57 | C++ lib (used by PDAL's `readers.e57`/`writers.e57`) | scan/point-cloud API, no tiling | yes | yes |
| CloudCompare | — | **GPL-2.0-or-later** ([license.txt](https://github.com/CloudCompare/CloudCompare/blob/master/license.txt)) | yes | E57, PLY, PTS, PCD, LAS/LAZ (format list **unverified**) | same | GUI + CLI batch | in-memory GUI tool | yes | yes |
| GDAL | — | MIT ([LICENSE.TXT](https://github.com/OSGeo/gdal/blob/master/LICENSE.TXT)) | yes, pushed 2026-12-15 | E57 **raster/image part only** ([driver docs](https://gdal.org/en/stable/drivers/raster/e57.html)); LAS/LAZ via PDAL/other drivers | raster/vector, no point E57 conversion | CLI, C/C++ lib | n/a for point clouds | yes | yes |
| copc.js (already in this SDK) | 0.0.9 ([npm](https://registry.npmjs.org/copc/latest)) | MIT ([registry metadata](https://registry.npmjs.org/copc/latest)) | yes | COPC | COPC | JS/WASM (browser) | chunked, spatially indexed reads | browser | browser |

Notes that matter for design:

- **PDAL cannot write EPT.** Only Entwine/Untwine produce EPT. PDAL has `writers.ept_addon`,
  which is an attribute-addon writer, not an EPT tiler ([writers list](https://pdal.io/en/stable/stages/writers.html)).
- **PotreeConverter 2.1.5 supports `--encoding BROTLI|UNCOMPRESSED` and chunk compression**
  ([main.cpp](https://github.com/potree/PotreeConverter/blob/develop/Converter/src/main.cpp)),
  although its README still says compression is "not yet available". Trust the CLI, not that README row.
- PotreeConverter vendors LASzip and links it statically
  (`add_subdirectory(Converter/libs/laszip)`, `target_link_libraries(PotreeConverter laszip)`,
  [CMakeLists](https://github.com/potree/PotreeConverter/blob/develop/CMakeLists.txt)), and
  installs `licenses/license_laszip.txt`. The binary therefore carries an Apache-2.0 obligation
  in addition to its own BSD-2.
- **COPC is not a generic LAZ.** COPC requires LAS PDRF 6, 7, or 8 plus the `copc` info and
  hierarchy VLRs ([COPC spec](https://copc.io/)). LAS 1.0–1.3 formats 0–5 must be migrated;
  waveform-packet semantics do not survive.
- This SDK already reads COPC, EPT, and LAS/LAZ in the browser:
  `CopcLoader` (`src/core/loader/EptLoader.ts`), `EptLoader`, `LasLazLoader` with
  `LASLAZWorker`; laz-perf WASM is inlined (`docs/sdk-design/LICENSE-AUDIT.md`, §3).
  Conversion is therefore **not required for viewing** — only for producing or exporting formats.

## 2. Pipeline loss profiles

Legend: ✔ preserved, ◐ preserved with caveat, ✘ dropped/lost, — n/a.

### 2.1 Attribute survival

| Pipeline | GPS time | RGB | NIR | Intensity | Classification | Flags / return info | Scan angle, user data, point source id | Normals | Extra bytes | Waveform | CRS |
|---|---|---|---|---|---|---|---|---|---|---|---|
| LAS/LAZ → Potree 2.0 (PotreeConverter) | ✔ double | ✔ uint16/channel | ✔ (fmt 8/10) | ✔ uint16 | ✔ (extended >31 handled) | ✔ return number, number of returns, classification flags | ✔ | ✘ no standard attribute | ✔ declared + copied as extra dims | ◐ fmt 4/5 dims declared; viewer rendering unverified | ◐ only via `--projection` string |
| LAS/LAZ → COPC (PDAL `writers.copc`) | ✔ | ✔ | ✔ PDRF 8 | ✔ | ✔ | ✔ | ✔ | ◐ only as extra bytes/dims | ✔ extra bytes VLR forwarded | ✘ PDRF 6–8 only | ◐ forwarded VLRs unless `LASF_Projection` (excluded) |
| LAS/LAZ → EPT (Entwine/Untwine) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ◐ per EPT schema, not a semantic | ✔ schema dims | ◐ depends on backing (`laszip` keeps files) | ✔ srs in `ept.json` |
| LAS/LAZ → 3D Tiles pnts (py3dtiles) | ✘ | ✔ RGB/RGBA uint8 | ✘ | ✘ unless batch table (per-tile, unverified) | ✘ unless batch table | ✘ | ✘ | ◐ only if writer emits NORMAL (unverified) | ✘ | ✘ | ✘ ECEF transform only |
| E57 → LAS/LAZ (PDAL) | — E57 has none | ✔ uint16 | — | ✔ | ✔ | ✘ no return info in E57 | ✘ per-scan pose/index lost, scans merged | ✔ `nor:normalX/Y/Z` | — | — | ◐ if set via `--a_srs`/writers |
| PLY/XYZ/PTS/PCD → LAS/LAZ (PDAL/laspy) | ✘ unless source dim present | ◐ PLY colors; XYZ usually none | ✘ | ◐ dim-name dependent | ◐ PLY/PCD only when present | ✘ | ✘ | ◐ PLY `nx/ny/nz` map to PDAL NormalX/Y/Z | ✘ | ✘ | ✘ unless assigned |
| COPC/EPT → LAS/LAZ (PDAL) | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ◐ dims only | ✔ | ✘ COPC | ◐ forward VLRs; see scale caveat |
| Potree 2.0 → LAS/LAZ (**no maintained tool — gap**) | ✘ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✘ | ✔ extra dims | ✘ | ◐ `projection` string |

Evidence for Potree attribute set: `computeOutputAttributes()` fixes the per-PDRF dimension
list (position int32, intensity uint16, return number, number of returns, classification,
classification flags, scan angle, user data, point source id, gps-time double, rgb uint16×3,
NIR) and appends parsed extra-bytes attributes
([PotreeConverter.h](https://github.com/potree/PotreeConverter/blob/develop/Converter/include/PotreeConverter.h)).
`metadata.json` persists every attribute with `name`, `size`, `type`, `min`, `max`, `scale`,
`offset`, plus a 1-byte histogram
([indexer.cpp](https://github.com/potree/PotreeConverter/blob/develop/Converter/src/indexer.cpp)).

Evidence for pnts semantics (only POSITION / POSITION_QUANTIZED / RGBA / RGB / RGB565 /
NORMAL / NORMAL_OCT16P / BATCH_ID exist; BATCH_ID indexes a batch table, not per-point
attributes): [3D Tiles 1.0 PointCloud spec](https://github.com/CesiumGS/3d-tiles/blob/main/specification/TileFormats/PointCloud/README.adoc).

Evidence for E57 dimension mapping: `e57ToPdal()`
([Utils.cpp](https://github.com/PDAL/PDAL/blob/master/plugins/e57/io/Utils.cpp)) maps
cartesian X/Y/Z, spherical range/azimuth/elevation, `nor:normal*`, intensity, colorRed/Green/Blue,
`cartesianInvalidState`→Omit, classification; everything else is dropped. The docs say
spherical point clouds are not supported, while `E57Reader.cpp` converts spherical dims to
cartesian — a doc/code disagreement worth flagging.

### 2.2 Precision loss

| Conversion | Where precision is lost | Bound |
|---|---|---|
| LAS/LAZ → LAS/LAZ (`writers.las forward=all`) | nowhere; scale/offset forwarded | lossless |
| LAS/LAZ → LAS/LAZ **without** `forward` | PDAL docs: "Scale/offset are not preserved from an input LAS file"; default scale `.01`, offset `0` ([writers.las](https://pdal.io/en/latest/stages/writers.las.html)) | ±5 mm per axis (1 cm grid) |
| LAS/LAZ → COPC | `writers.copc` default scale `.01`, offset `0` unless `forward=scale,offset` ([writers.copc](https://pdal.io/en/latest/stages/writers.copc.html)) | ±5 mm per axis; forwarded scale/offset: source precision |
| LAS/LAZ → Potree 2.0 | positions requantized to int32; `scale = max(min(source scales), extent/2^30)`, `offset = bbox min`, 30 usable bits ([computeScaleOffset](https://github.com/potree/PotreeConverter/blob/develop/Converter/include/PotreeConverter.h)) | ≤ scale/2; at 10 km extent ≈ 9 µm; single-file sources keep source scale if finer |
| Multi-source → Potree 2.0 | merged dataset takes the coarsest source scale, and may emit "scale/offset/bounding box were adjusted" | worst source scale / 2 |
| LAS/LAZ → EPT (`laszip` backing) | none; original LAZ chunks are stored ([COPC/EPT comparison](https://copc.io/)) | lossless |
| LAS/LAZ → EPT (`binary`/`zstandard` backing) | quantized per EPT schema `scale`/`offset`; precision decided by producer config | schema-dependent |
| LAS/LAZ → 3D Tiles pnts | float32 POSITION (or uint16 quantized + volume scale) | float32 ~1e-7 relative; ~cm at 10 km from origin without RTC; uint16 quantization ≈ extent/65535 |
| E57 → LAS/LAZ | E57 cartesian doubles → LAS int32 with default `.01` scale | ±5 mm unless explicit `scale`/`offset` |
| PLY (float32) → LAS/LAZ | writer default `.01` grid | ±5 mm plus float32 source error |
| XYZ text → LAS/LAZ | writer default `.01` grid | ±5 mm |
| COPC → LAS/LAZ | none when `forward=scale,offset` (docs explicitly recommend it) | lossless |

## 3. Integration options and license consequences

| Integration | Copyleft consequence | BSD-2 SDK verdict |
|---|---|---|
| Bundle WASM in a worker (e.g. laz-perf) | Apache-2.0: ship license + NOTICE, no source obligation | allowed; already practiced for laz-perf (`docs/sdk-design/LICENSE-AUDIT.md`) |
| npm dependency, MIT/Apache/BSD | attribution only | allowed |
| Native static link into a shipped binary | LGPL-2.1 static link = derivative work; must offer relinkable objects and library source; GPL-3.0 static link = whole binary GPL | **not allowed without legal review**; do not link Entwine/Untwine/CloudCompare |
| Dynamic link to LGPL library | allowed if user can replace the library and notice/source is provided | possible but operationally fragile for an npm SDK; not recommended |
| Spawn external CLI binary (subprocess) | separate program; GPL tool stays GPL, output is not automatically GPL | allowed; ship the tool separately (not inside the npm tarball), document its license, do not link |
| Separate container/backend service | aggregation, not linking; distributing an image containing GPL code still requires GPL compliance for that image (source offer) | recommended boundary for Untwine; legal review before distributing images |
| SaaS (e.g. Cesium ion) | proprietary service terms; data leaves the deployment | allowed technically; conflicts with offline/on-prem requirements; terms **unverified** |

Hard rules for the SDK:

1. No GPL/LGPL/AGPL code in `dist/`, in worker bundles, or in the npm tarball. This excludes
   Untwine (GPL-3.0) and CloudCompare (GPL-2.0-or-later) from any bundled path.
2. Entwine (LGPL-2.1) only as a separately installed executable/container, never as a linked
   library in a distributed binary without review.
3. PotreeConverter binary is BSD-2 **plus** Apache-2.0 LASzip; if the backend ships the binary,
   it must also ship `license_laszip.txt` and the LASzip NOTICE obligations.
4. Python/Node converters (py3dtiles Apache-2.0, 3d-tiles-tools Apache-2.0, laspy BSD-2) can be
   dependencies of a backend service, not of the browser bundle.

## 4. Validation hooks

Acceptance gate per conversion step; all checks run on the produced artifact, not on logs.

| Check | Source of truth | Command / field |
|---|---|---|
| Point count | LAS header; Potree `metadata.json.points`; COPC info VLR; EPT `ept.json.points` | `pdal info --summary out.laz \| jq '.summary.num_points'`; `jq '.points' metadata.json` |
| Bounds | LAS header min/max; Potree `metadata.json.boundingBox`; EPT `bounds` | `pdal info --summary out.copc.laz \| jq '.summary.bounds'` |
| CRS | LAS WKT VLR (record 2112) / GeoTIFF keys; EPT `srs`; Potree `metadata.json.projection` | `pdal info --summary out.laz \| jq '.summary.srs.wkt'`; compare with `pyproj.CRS.equals()` |
| Attribute min/max/mean/count | PDAL stats per dimension | `pdal info --stats --dimension Intensity in.laz` vs output |
| Attribute checksum | dimension-wise sum/hash over decoded values | laspy: iterate chunks, accumulate `sum` and `hashlib.blake2b(arr.tobytes()).hexdigest()` per dimension |
| Position fidelity | decoded coordinates | compare `src_xyz` vs `out.int32 * scale + offset`; tolerance = `scale/2` (or 1 cm when no forwarding) |
| Hierarchy integrity (COPC) | info VLR point count vs sum over hierarchy pages | walk pages with `copc.js` `Copc.loadPointData` per node and sum counts |
| Tile structure (3D Tiles) | `tileset.json` + content existence | `npx 3d-tiles-tools analyze -i out/tileset.json`; verify every `content.uri` resolves |

Minimal checksum pattern (laspy, per attribute; no framework):

```python
import hashlib, laspy, numpy as np
def digest(path, dims):
    las = laspy.read(path)
    return {d: hashlib.blake2b(np.asarray(las[d]).tobytes()).hexdigest() for d in dims}
```

Do **not** checksum coordinates across a resampling step: Potree 2.0 applies Poisson-disk
sampling by default (`-m poisson`), so counts and point identity legitimately change. Validate
global bounds, CRS, and per-attribute distributions instead; only validate exact counts for
1:1 pipelines (LAS→COPC/EPT, COPC/EPT→LAS).

## 5. Performance and scale

| Path | Practical ceiling | Evidence / note |
|---|---|---|
| Browser WASM LAZ decode (laz-perf 0.0.7) | chunk-level decode only; whole-file decode is heap-bound | laz-perf WASM in `LASLAZWorker`; browser heap limit is an engineering budget, not a measured number here |
| Browser COPC/EPT/Potree viewing | billions of points only via LOD/chunked range requests | `CopcLoader`/`EptLoader`; COPC spec: 589-byte header is enough to start reading ([copc.io](https://copc.io/)) |
| PotreeConverter | out-of-core; intermediate chunks on disk (`--chunkdir`, `--compress-chunks`, `--keep-chunks`) | [main.cpp](https://github.com/potree/PotreeConverter/blob/develop/Converter/src/main.cpp), [paper](https://www.cg.tuwien.ac.at/research/publications/2020/SCHUETZ-2020-MPC/) |
| PDAL stream mode | streaming for LAS/COPC/EPT/E57 readers; `writers.copc` buffers points in a grid | stage docs above |
| Untwine | disk-spilling staging buffers; memory ~ threads × buffers | [README](https://github.com/hobuinc/untwine/blob/main/README.md) |
| Entwine | vendor claim: hundreds of billions of points, lossless, remote I/O | [readme](https://github.com/connormanning/entwine/blob/master/readme.md) — vendor claim, not independently measured |
| py3dtiles | in-process numpy/numba tiling; large-dataset memory behaviour **unverified** | [pyproject](https://gitlab.com/py3dtiles/py3dtiles/-/raw/main/pyproject.toml) |
| 3d-tiles-tools | per-file streaming; not a tiler | [README](https://github.com/CesiumGS/3d-tiles-tools/blob/main/README.md) |

Consequence: browser-side conversion is only viable for small inputs and canonical LOD formats.
Anything at 10⁸+ points belongs in the backend, producing COPC/EPT/Potree, then served as
range requests.

## 6. Recommended default stack

| Concern | Default | Why |
|---|---|---|
| Canonical interchange/archive | **COPC** produced by PDAL `writers.copc` with `forward=scale,offset,vlr` | BSD-3 pipeline, lossless with forwarding, streamable reads, already viewable in this SDK, avoids any copyleft |
| Viewer delivery | COPC directly; Potree 2.0 only when a Potree-only client or pre-tiled assets are required | the SDK loads COPC/EPT/Potree natively (`src/core/loader/`) |
| Legacy/format-required Potree output | PotreeConverter 2.1.5 as an external subprocess | BSD-2 + Apache-2.0 LASzip; no linking into the SDK; ship LASzip license text if the binary is redistributed |
| EPT | only for existing Entwine infrastructure; otherwise avoid | extra format, LGPL tool, no advantage over COPC for this SDK |
| 3D Tiles | py3dtiles subprocess from LAS/COPC; use `3d-tiles-tools` for post-processing/1.1 migration | Apache-2.0 both; accept and document pnts attribute loss |
| E57 ingest | PDAL `readers.e57` subprocess (`libE57Format`, BSL-1.0) | only maintained open path; Cartesian-only, scans merged, poses lost |
| PLY/XYZ/PTS/PCD ingest | PDAL readers or laspy into LAS/LAZ with an explicit `scale`/`offset` | avoid the `.01` default silently changing precision |
| Validation | PDAL stats + local count/bounds/CRS checksum gate between every stage | catches the two real risks: dropped attributes and scale/offset drift |
| GPL tools (Untwine, CloudCompare) | isolated container only, never shipped in the npm package | license boundary; legal review before image distribution |

## 7. Open risks

1. **Copyleft boundary is operational, not just legal.** A container image containing Untwine
   (GPL-3.0) is still a GPL distribution; "separate process" removes linking obligations but
   not source-offer obligations. Legal review required before shipping any such image.
2. **PDAL default scale silently degrades E57/PLY/XYZ→LAS to 1 cm.** Every writer invocation
   must pass `scale`/`offset` explicitly or forward them; otherwise precision loss is invisible.
3. **COPC forces PDRF 6–8.** Conversion from LAS 1.0–1.3 formats 0–5 changes the point format
   and drops waveform data; extra-bytes datatype 0 is ignored by `readers.copc`
   ([docs warning](https://pdal.io/en/latest/stages/readers.copc.html)).
4. **Potree 2.0 has no normal semantic.** Normals survive only as extra dimensions; any consumer
   expecting `normal` must be adapted. Potree→LAS/LAZ has no maintained exporter — a custom
   `octree.bin` + `hierarchy.bin` decoder is needed (positions already int32-quantized).
5. **3D Tiles is lossy for point attributes.** pnts carries positions, color, normals, batch ids
   only; GPS time, intensity, classification and return info do not survive unless smuggled into
   tile metadata. 3D Tiles 1.1 replaces pnts with glTF; `3d-tiles-tools upgrade --targetVersion 1.1`
   converts, but downstream consumers must be checked.
6. **3D Tiles carries no source CRS.** Only an ECEF transform; the source CRS must be recorded
   externally or it is lost.
7. **py3dtiles is self-classified "Development Status :: 3 - Alpha"** and its tiling memory
   behaviour at 10⁸+ points is unverified in this research.
8. **E57 coverage is narrower than the format.** PDAL merges multiple scans, drops scan poses,
   indices and E57 extension data; spherical support contradicts the docs; normals only survive if
   the E57 uses `nor:normal*` names.
9. **PotreeConverter README contradicts its CLI** (compression) and its vendored LASzip version is
   not recorded in the top-level license; provenance must be pinned per release before
   redistribution.
10. **laz-perf npm build (0.0.7) is far behind upstream C++ (3.4.0).** The SDK's browser decoder
    should be treated as a pinned build with its own provenance record (already noted in
    `docs/sdk-design/LICENSE-AUDIT.md`).
11. **Open3D is not an LAS/E57 converter.** Its format list could not be verified from the rendered
    docs (JS-only page); do not plan a pipeline around it without a local check.
12. **Windows support is conda/Docker-dependent** for PDAL/Untwine/Entwine; only PotreeConverter
    ships a documented prebuilt Windows binary. Native MSVC builds are unverified.
