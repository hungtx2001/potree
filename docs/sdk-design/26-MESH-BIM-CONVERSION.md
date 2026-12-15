# 26 — Mesh & BIM Conversion

Scope: OBJ, FBX, STL, PLY, glTF/GLB, 3D Tiles, IFC. None of this is implemented; this document
fixes the pipeline contracts and the preservation claims we are allowed to make.

## 1. Mesh → glTF/GLB

Recommended pipeline:

| Input | Tool | Output | Notes |
|---|---|---|---|
| OBJ/MTL | Assimp (`assimp export in.obj out.glb`) or glTF-Transform | GLB | OBJ axes/units ambiguous; record assumption |
| FBX | Assimp import | GLB | Assimp's FBX importer is a clean-room reverse implementation, not the Autodesk SDK; materials/animation fidelity varies |
| STL | Assimp | GLB | no color/material beyond extensions |
| PLY mesh | Assimp/Open3D | GLB | vertex colors/normals; no UVs guaranteed |
| glTF/GLB | glTF-Transform | GLB | optimization, compression, texture conversion |

Post-processing with glTF-Transform:
- prune unused nodes/accessors, dedupe materials;
- `meshopt` or Draco compression (record which; Draco is lossy for quantization);
- texture resize/transcode (KTX2/Basis Universal when supported);
- validate with `gltf-validator` (Khronos) before publish.

Mandatory metadata in the manifest:
- axis convention and unit scale applied;
- whether materials/textures were converted or dropped;
- compression mode and quantization bits;
- source → output node count, triangle count, material count.

## 2. Mesh → 3D Tiles

- Tooling: `3d-tiles-tools` (Apache-2.0) or `py3dtiles` (Apache-2.0).
- 3D Tiles requires a georeferenced placement: a `tileset.json` with `boundingVolume` and, for
  ECEF content, an appropriate transform / `RTC_CENTER`.
- A local mesh with no CRS cannot be published as a georeferenced tileset. Either:
  - the user supplies an explicit placement (CRS + origin + rotation + scale), or
  - output is a non-georeferenced 3D Tiles tileset for local viewing (clearly marked).
- LOD: generate multiple geometric-error levels; do not claim automatic LOD when only one level
  exists.
- Tileset content: prefer glTF/GLB content (3D Tiles 1.1); b3dm is legacy but widely supported.
  Record the content type.

Validation:
- tileset loads in CesiumJS and VisoraQ's Cesium adapter;
- bounding volumes contain their content (validator);
- screen-space error behaves monotonically across levels;
- no 404s for external tilesets/textures/buffers.

## 3. IFC → glTF / 3D Tiles

Recommended: IfcOpenShell (`IfcConvert`) as an **external process**.

```
IfcConvert model.ifc model.glb
```

- IfcOpenShell is LGPL-3.0: subprocess/container use only; do not statically link into the SDK.
  If a WASM preview is needed, web-ifc (MPL-2.0) is a separate browser path, not the production
  converter.
- IFC geometry conversion is lossy: parametric solids become meshes, property sets are dropped by
  default, and storey structure is flattened unless explicitly exported.
- Semantics: export BIM properties to a sidecar (JSON/SQLite) and reference it from the manifest;
  do not pretend glTF carries IFC semantics.
- Georeferencing: IFC4 `IfcMapConversion` / `IfcSite` gives a projected CRS and reference point.
  Converting to 3D Tiles requires an ECEF placement; missing georeferencing means a local-only
  asset, never a guessed position.
- Units: IFC length unit may be mm; apply and record conversion to metres.

## 4. Preservation matrix

| Property | OBJ→GLB | FBX→GLB | STL→GLB | PLY→GLB | IFC→GLB | Mesh→3D Tiles |
|---|---|---|---|---|---|---|
| Geometry | yes | usually | yes | yes | yes, tessellated | yes |
| Vertex normals | if present | usually | no (generated) | if present | generated | as encoded |
| UVs | if present | usually | no | if present | some | as encoded |
| Materials | MTL subset | partial | no | no | converted PBR subset | as encoded |
| Textures | yes | partial | no | no | embedded/extracted | embedded |
| Node hierarchy | limited | partial | no | no | flattened unless configured | tileset hierarchy |
| Animation | no | partial | no | no | no | no |
| BIM properties | no | no | no | no | sidecar (required) | sidecar |
| Georeference | no | no | no | no | from IfcMapConversion | explicit tileset placement |
| Units | ambiguous | ambiguous | ambiguous | ambiguous | declared in IFC | explicit in tileset |

"Partial" means the tool may preserve it depending on source features; it is not a guarantee.

## 5. Compression and quality options

| Option | Tool | Loss |
|---|---|---|
| Draco | glTF-Transform | quantization of positions/normals/UVs (configurable) |
| meshopt | glTF-Transform | vertex/index compression, generally lossless for attributes |
| KTX2/Basis | glTF-Transform + toktx/basisu | texture recompression is lossy |
| Texture resize | glTF-Transform | resolution loss |
| Mesh decimation | Assimp/Open3D | geometry loss; must be explicit |
| LOD generation | 3d-tiles-tools / custom | simplification per level |

Never enable compression or decimation silently. The manifest records each choice and the
validator reports triangle/texture deltas.

## 6. Unsupported / legal constraints

- **Revit (RVT), Navisworks (NWD)**: proprietary; conversion requires Autodesk SDK/APS or ODA
  (commercial license). Not in scope without a signed agreement.
- **FBX SDK**: proprietary and not redistributable with the SDK; Assimp is used instead, with
  fidelity limits.
- **SketchUp (SKP)**: proprietary SDK; not supported.
- **3D Tiles terrain vs mesh**: do not mix them in one layer without declaring the content type.
- **Cesium ion**: not used; terrain/imagery must be self-hosted (see `25-...`).

## 7. Open questions

1. Which IFC property export format becomes canonical (JSON sidecar vs GeoPackage table)?
2. Do we support b3dm output for legacy consumers, or glTF content only?
3. Maximum texture size / KTX2 support matrix for target browsers.
4. Whether mesh LOD generation is part of conversion or a separate "optimize" job.
