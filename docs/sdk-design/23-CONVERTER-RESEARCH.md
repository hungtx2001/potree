# 23 — Converter Research

All license claims below are from the upstream repository/LICENSE at the time of writing
(December 2026 baseline), with the source URL recorded. "Verify at pin" means the integration
must record the exact commit/container digest; upstream licenses can change between releases.

## 1. Tool inventory

| Tool | License | Interface | Primary use | Scale / streaming | Integration class | Notes |
|---|---|---|---|---|---|---|
| PDAL | BSD-3-Clause (`github.com/PDAL/PDAL`, `LICENSE.txt`) | C++ library + CLI + JSON pipelines | LAS/LAZ/COPC/EPT/E57/PLY/PCD/XYZ, filters, writers | out-of-core for many pipelines; no browser | subprocess or linked lib | default point-cloud workhorse |
| GDAL/OGR | MIT/X (`github.com/OSGeo/gdal`, `LICENSE.TXT`) | C/C++ lib + CLI | raster + vector + terrain inputs, COG, tiles, reprojection | yes (COG/overviews, OGR streaming) | subprocess or linked lib | optional drivers may pull extra licenses (DXF, ECW/MrSID); MVT write and `-makevalid` need GEOS (LGPL-2.1) |
| PROJ | MIT/X (`github.com/OSGeo/PROJ`) | C/C++ lib + CLI | CRS transformation, datum/geoid pipelines | n/a | linked lib (GDAL/PDAL already use it) | must not bypass; used for every CRS op |
| PotreeConverter | BSD-2-Clause (`github.com/potree/PotreeConverter`) | C++ CLI | LAS/LAZ → Potree octree (`cloud.js` / `metadata.json`) | out-of-core, tile generation | subprocess | pin version; output layout differs by release |
| Entwine | LGPL-2.1 (`github.com/Connormanning/entwine`, LICENSE text "LGPL2") | C++ CLI | LAS/LAZ → EPT | out-of-core | subprocess/container | LGPL: linking/bundling review needed |
| Untwine | GPL-3.0 (`github.com/hobuinc/untwine`) | C++ CLI | LAS/LAZ → COPC (EPT unconfirmed), faster | out-of-core | subprocess/container only | **do not link** into SDK; GPL |
| LASzip | Apache-2.0 (`github.com/LASzip/LASzip`) | C++ lib + CLI | LAZ codec | streaming | linked/subprocess | used by PDAL |
| laz-perf | Apache-2.0 (`github.com/hobuinc/laz-perf`) | C++/JS/WASM + npm `laz-perf` | LAZ decode/encode in browser/worker | per-chunk | WASM bundle | already inlined in current viewer workers |
| Open3D | MIT (`github.com/isl-org/Open3D`) | C++/Python lib | mesh/point processing, registration, normals, PLY/OBJ/STL | in-memory | subprocess (Python) | not a tiling tool |
| libE57Format | BSL-1.0 (`github.com/asmaloney/libE57Format`) | C++ lib | E57 read; PDAL E57 plugin dependency | in-memory stream | linked into PDAL | E57 writer from PDAL not guaranteed |
| Tippecanoe | BSD-2-Clause (`github.com/felt/tippecanoe`, formerly mapbox) | C++ CLI | GeoJSON/CSV → MVT/PMTiles/MBTiles | out-of-core | subprocess | vector tiling/simplification; PMTiles output 2.17+ |
| 3d-tiles-tools | Apache-2.0 (`github.com/CesiumGS/3d-tiles-tools`) | Node CLI/lib | glTF/OBJ → 3D Tiles, tileset validation | file-based | subprocess/Node | georeferencing must be supplied |
| py3dtiles | Apache-2.0 (GitLab `py3dtiles/py3dtiles`) | Python lib/CLI | point cloud/mesh → 3D Tiles | out-of-core | subprocess | verify LAS/LAZ support at pin |
| glTF-Transform | MIT (`github.com/donmccurdy/glTF-Transform`) | JS library/CLI | glTF/GLB optimization, Draco/meshopt, textures | file-based | Node | good for asset pipeline |
| Assimp | BSD-3 (`github.com/assimp/assimp`) | C++ lib + CLI | OBJ/FBX/STL/PLY → glTF | in-memory | subprocess | FBX importer is reverse-engineered, not Autodesk SDK |
| IfcOpenShell | LGPL-3.0 (`github.com/IfcOpenShell/IfcOpenShell`) | C++/Python lib/CLI | IFC read/convert | in-memory | subprocess only | LGPL-3: dynamic linking has obligations; separate process safest |
| web-ifc | MPL-2.0 (`github.com/ThatOpen/engine_web-ifc`) | WASM/JS | IFC read in browser | per-model | WASM bundle | MPL is file-level copyleft; modifications to MPL files must be published |
| cesium-terrain-builder (CTB) | Apache-2.0 (`github.com/geo-data/cesium-terrain-builder`, `LICENSE.md`) | C++ CLI | GeoTIFF DEM → quantized-mesh terrain + `layer.json` | tile generation | subprocess/container | maintenance should be checked at pin |
| tin-terrain | MIT (`github.com/heremaps/tin-terrain`) | CLI | DEM → quantized mesh, faster/less feature-rich | tile generation | subprocess | alternative to CTB |
| quantized-mesh-encoder | MIT (`github.com/kylebarron/quantized-mesh-encoder`) | Python lib | encode quantized mesh | file-based | subprocess | library, not a full tiler |
| PMTiles tools | BSD-3 reference impl (`github.com/protomaps/PMTiles`); spec CC0 | Go/JS CLI/lib | MBTiles → PMTiles, serve/range | range requests | subprocess / static hosting | do not confuse spec license with tooling |
| Cesium ion | commercial | SaaS | terrain/imagery tiling | n/a | forbidden default | not used; self-hosted requirement |

## 2. Integration classes and what they mean

| Class | How it runs | License consequence |
|---|---|---|
| A. External executable | `spawn` a binary; no linking | separate programs; distributing the binary still carries its license (GPL: source offer) |
| B. Container | ship a Docker image containing the tool | GPL/LGPL binaries distributed inside the image → full compliance obligations |
| C. Dynamic link | link a `.so`/`.dll` at runtime | derivative-work questions; LGPL allows with relink conditions |
| D. Static link / bundle | compile into our binary | strongest derivative-work claim; avoid GPL; LGPL requires object files/relink |
| E. WASM/JS bundle | ship `.wasm`/JS inside the npm package | distribution of the component; its license applies |
| F. SaaS/network | call a service over HTTP | AGPL adds network-source obligations if AGPL code is used; otherwise separate service |

Rules:
- **GPL-3 (Untwine)**: class A or B only; never C/D/E.
- **AGPL-3**: do not copy code. Running an unmodified AGPL service in a SaaS still triggers
  source-offer obligations for that service; prefer non-AGPL tools (WebODM is AGPL-3 and is a
  behavioral reference only — see `30-CONVERTER-LICENSE-AUDIT.md`).
- **LGPL-2.1/LGPL-3 (Entwine, IfcOpenShell)**: class A/B preferred; class C allowed with
  relink/replace rights; class D/E needs legal review and object-file publication.
- **MPL-2.0 (web-ifc)**: class E allowed; modifications to MPL-covered files must be published.
- **BSD/MIT/Apache-2.0**: any class, retain notices; Apache-2.0 also requires license text and
  NOTICE retention.

## 3. Recommended default stack

| Job | Default | Alternatives |
|---|---|---|
| LAS/LAZ → COPC | PDAL `writers.copc` (not streamable) for medium; Untwine (GPL-3) for very large | Entwine → EPT |
| LAS/LAZ → EPT | Entwine (LGPL-2.1) | Untwine EPT output unconfirmed |
| LAS/LAZ → Potree | PotreeConverter 2.1.5 (BSD-2, statically links LASzip) | none mature |
| LAS/LAZ → 3D Tiles | py3dtiles (in-memory) | 3d-tiles-tools (no LAS/LAZ input) |
| E57 → LAS/LAZ | PDAL + libE57Format | none mature |
| PLY/PCD/XYZ/PTS → LAS/LAZ | PDAL | Open3D |
| CRS/reprojection | PROJ via PDAL/GDAL | pyproj (Python) |
| GeoTIFF → COG | GDAL `gdal_translate -of COG` | rio-cogeo |
| Orthophoto tiling | GDAL `gdal2tiles`/`gdal_retile` | tile servers |
| DEM → quantized mesh | own tiler: `gdalwarp` + `pymartini`/`pydelatin` + `quantized-mesh-encoder` | CTB (stale reference), tin-terrain (archived) |
| Vector → MVT/PMTiles | Tippecanoe | GDAL + tippecanoe |
| Vector format conversion | GDAL/OGR | — |
| Mesh → glTF | glTF-Transform + Assimp | Open3D |
| Mesh → 3D Tiles | 3d-tiles-tools / py3dtiles | — |
| IFC → glTF/3D Tiles | IfcOpenShell (subprocess) | web-ifc (browser preview) |

## 4. Dependency discovery and version pinning

- Adapters must report `toolName`, `version`, `licenseId`, and the exact invocation used.
- Containers are pinned by digest; CLIs by version string checked at startup
  (`pdal --version`, `gdalinfo --version`, `PotreeConverter --help`).
- Missing tools produce a typed `ConverterUnavailable` error; never silently fall back to a
  different tool that changes semantics.
- Version changes that alter output structure (Potree metadata, EPT schema) require a manifest
  `converter.version` bump and a regression fixture.

## 5. Supporting research and remaining gaps

Detailed research notes:
- `research/pointcloud-conversion.md` — 15 tools, versions/maintenance, loss profiles, PDAL
  scale/COPC caveats, PotreeConverter 2.1.5 (BSD-2 + static LASzip).
- `research/gis-conversion.md` — raster/terrain/vector tool matrix, GDAL/CTB/tin-terrain
  findings, vertical datum/CRS pitfalls.
- `research/processing-pipeline.md` — queue, sandbox defaults, manifest/adapter protocol.

Resolved by research: PotreeConverter 2.1.5 output contract; py3dtiles LAS/LAZ input (alpha,
in-memory); CTB last commit 2018 and tin-terrain archived; PDAL has no EPT writer.

Remaining gaps before implementation:
1. Legal: GDAL build flags (DXF/libdxfrw, ECW/MrSID) and GEOS (LGPL-2.1) obligations in a
   distributed image.
2. Legal: shipping any container that includes Untwine (GPL-3) or CloudCompare (GPL-2).
3. Runtime: measured memory of py3dtiles/Open3D on 10⁸+ points (currently unverified).
4. Pinned versions for every container digest and a regression fixture per output format.
