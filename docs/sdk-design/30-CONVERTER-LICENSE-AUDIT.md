# 30 — Converter License Audit

Integration mode changes the obligation. The same tool can be acceptable as an external
executable and unacceptable as a statically linked, distributed dependency.

## 1. Tool licenses (verified at time of writing)

| Tool | SPDX | Evidence | Integration allowed |
|---|---|---|---|
| PDAL | BSD-3-Clause | `github.com/PDAL/PDAL` `LICENSE.txt` (3-clause text) | subprocess, linked, container |
| GDAL/OGR | MIT/X11 | `github.com/OSGeo/gdal` `LICENSE.TXT` | subprocess, linked, container; optional drivers may pull ECW/MrSID/DXF |
| GEOS | LGPL-2.1 | `github.com/libgeos/geos` `COPYING` | linked into GDAL for MVT write/`-makevalid`; LGPL distribution obligations apply to the image |
| PROJ | MIT/X11 | `github.com/OSGeo/PROJ` `COPYING` | linked (via GDAL/PDAL) |
| PotreeConverter | BSD-2-Clause + statically linked LASzip Apache-2.0 | `github.com/potree/PotreeConverter` `LICENSE`, `CMakeLists.txt`, `licenses/license_laszip.txt` | subprocess/container; ship LASzip license/notice with the binary |
| Entwine | LGPL-2.1 | `github.com/Connormanning/entwine` `LICENSE` ("LGPL2") | subprocess preferred; container requires LGPL distribution compliance |
| Untwine | GPL-3.0 | `github.com/hobuinc/untwine` (GitHub license API) | **subprocess/container only; never link/bundle into the SDK** |
| LASzip | Apache-2.0 | `github.com/LASzip/LASzip` | linked/subprocess/WASM with notices |
| laz-perf | Apache-2.0 | `github.com/hobuinc/laz-perf`, npm metadata | WASM/linked with notices |
| Open3D | MIT | `github.com/isl-org/Open3D` `LICENSE` | subprocess (Python) |
| CloudCompare | GPL-2.0-or-later | `github.com/CloudCompare/CloudCompare` `license.txt` | **do not bundle/link**; external tool only |
| libE57Format | BSL-1.0 | `github.com/asmaloney/libE57Format` | linked into PDAL/subprocess |
| Tippecanoe | BSD-2-Clause | `github.com/felt/tippecanoe` (formerly mapbox) | subprocess/container |
| 3d-tiles-tools | Apache-2.0 | `github.com/CesiumGS/3d-tiles-tools` | Node subprocess |
| py3dtiles | Apache-2.0 | GitLab `py3dtiles/py3dtiles` `LICENSE` | subprocess |
| glTF-Transform | MIT | `github.com/donmccurdy/glTF-Transform` | Node subprocess/library |
| Assimp | BSD-3-Clause | `github.com/assimp/assimp` (`LICENSE`) | subprocess/library |
| IfcOpenShell | LGPL-3.0 | `github.com/IfcOpenShell/IfcOpenShell` (GitHub license API) | **subprocess/container; dynamic link only with relink rights; never static/WASM bundle** |
| web-ifc | MPL-2.0 | `github.com/ThatOpen/engine_web-ifc` | WASM/JS; publish modifications to MPL files |
| cesium-terrain-builder | Apache-2.0 | `github.com/geo-data/cesium-terrain-builder` `LICENSE.md` | reference only; last commit 2018, unmaintained |
| tin-terrain | MIT | `github.com/heremaps/tin-terrain` | reference only; archived (last commit 2023) |
| quantized-mesh-encoder | MIT | `github.com/kylebarron/quantized-mesh-encoder` | subprocess/library |
| PMTiles tools | BSD-3 (reference impl); spec CC0 | `github.com/protomaps/PMTiles` `LICENSE` | subprocess/static |
| Cesium ion | commercial | vendor terms | not used; self-hosted requirement |
| WebODM | AGPL-3.0 | `OpenDroneMap/WebODM` `LICENSE.md` | **do not copy code; behavioral reference only** (see §5) |
| Autodesk FBX SDK / Revit / ODA | proprietary | vendor EULA | not distributable without agreement |

Unverified at this baseline:
- Exact GDAL build flags used by a future distribution image, and whether the DXF driver
  (libdxfrw-derived, GPL lineage) is included. Resolve before shipping a GDAL build with DXF.
- Whether a given Entwine release is LGPL-2.1-only or later; read the shipped `LICENSE` at pin.
- PotreeConverter release-to-output-format mapping (verify commit and behavior).

## 2. Integration-mode obligations

| Mode | What ships | Obligation |
|---|---|---|
| External executable | tool installed separately by customer | our code is separate; if we distribute the binary, its license applies |
| Docker image | tool binary inside image | full license compliance for every distributed component (GPL: source offer; LGPL: relink/notice; Apache: NOTICE) |
| Dynamic link | `.so`/`.dll` at runtime | LGPL allows with replace/relink rights; GPL effectively contaminates; avoid |
| Static link | compiled into our binary | strongest derivative claim; only permissive licenses |
| WASM/npm bundle | wasm/js in the package | distribution of that component; notices + source for GPL/MPL modifications |
| SaaS/network | server-side process | no distribution, but AGPL network clause can require source for service users; avoid AGPL |

## 3. Default distribution policy

1. **Open SDK (`@visoraq/potree`)**: zero converters. Only permissively licensed runtime code
   (three, laz-perf/brotli WASM already audited separately).
2. **CLI (`@visoraq/convert-cli`)**: download/install PDAL, GDAL, PotreeConverter as external
   dependencies; do not bundle GPL tools. Provide an install script/documentation, not a binary
   redistribution, where possible.
3. **Self-hosted image**: permissive-only default image (PDAL, GDAL, PotreeConverter, CTB,
   Tippecanoe, 3d-tiles-tools). A separate "GPL extras" image may include Untwine/IfcOpenShell
   only with a compliance review and source offer.
4. **Enterprise/custom**: IfcOpenShell conversion as a separately licensed container; customer
   accepts the LGPL obligations or we obtain a commercial license (verify availability).
5. **Proprietary formats**: Revit/FBX SDK require separate commercial agreements; no implicit
   redistribution.

## 4. Required notices and artifacts

For every distributed artifact that contains third-party code:
- `THIRD-PARTY-NOTICES` with full license texts (Apache-2.0, BSD-2/3, MIT, BSL-1.0, MPL-2.0 as
  applicable) and copyright lines;
- SBOM (CycloneDX) per image/package;
- source offer for GPL/LGPL binaries distributed in images (link + version + written offer);
- container digest and build recipe so the corresponding source is reproducible;
- attribution for datasets is separate (manifest `provenance.attribution`) and never inferred.

This is additive to the SDK-level gaps already recorded in `LICENSE-AUDIT.md` (missing laz-perf,
brotli, zstd, shapefile notices; restricted texture).

## 5. WebODM / AGPL note

`OpenDroneMap/WebODM` is AGPL-3.0 (verified `LICENSE.md`). The fork branch
`origin/feature/webodm-sync` is a Potree-derived BSD-2 branch with behavior parity work; its
`TransformationTool.js` contains no AGPL header (the earlier grep hit was `dragPlane`, not AGPL).
Policy:
- Do not copy WebODM source into VisoraQ.
- Behavioral parity (measurement semantics, touch mapping) is fine to reimplement independently.
- If a future integration runs WebODM as a separate service, treat AGPL network obligations as a
  legal decision, not an engineering detail.
- Keep this note in the license audit when the conversion pipeline mentions WebODM-derived
  behavior.

## 6. Security obligations for converter execution

License compliance does not replace sandboxing. Required:
- untrusted uploads never reach a shell; argv arrays only;
- rootless, read-only containers, no network, dropped capabilities, cgroup limits;
- archive extraction limits (entries, ratio, size, path, no symlinks);
- process-group kill and scratch cleanup;
- pinned images by digest; no `latest`;
- structured errors; never parse human-readable stderr as a contract;
- audit log of tool version/digest/argv (secrets redacted).

## 7. Open legal questions (must be answered before GA)

1. Can Entwine be shipped in a container (LGPL) without publishing our adapter code? (Subprocess
   invocation is the safer default; confirm with counsel.)
2. IfcOpenShell: confirm commercial license availability or accept subprocess+LGPL obligations.
3. GDAL build with DXF: include or exclude the driver? If included, what is the actual license of
   the shipped binary?
4. Autodesk/ODA terms for any future RVT/FBX support.
5. PMTiles reference implementations vs spec licensing in our notices.
6. Whether dataset attribution/license fields create legal obligations for redistribution
   (they are recorded, not enforced).
