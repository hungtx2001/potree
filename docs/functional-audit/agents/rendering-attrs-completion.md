# R03/R13/R14/R15/R11 rendering and attribute completion

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `881f3f17`.
Owner scope: `src/core/rendering/**`, `src/core/materials/**` + shaders,
`src/core/loader/**`, POC/EPT/COPC/LAS workers, viewer material/attribute
selection. No profile, annotation, selection/transform, serialization,
camera/Cesium or `VolumeTool` changes.

## R03 HQ shape/opacity

HQ splatting renders circular weighted kernels and full-opacity splats only.
`HQSplatRenderer` now exposes the capability instead of silently claiming the
user setting:

- `static SUPPORTED_SHAPES` = `{PointShape.CIRCLE}`;
- `supportsPointShape(shape)`, `supportsOpacity(opacity)`;
- per-cloud, once-per-value `hq_unsupported` viewer event and a console warning
  when `shape !== CIRCLE` or `opacity !== 1`. The depth/attribute passes still
  force circles/full opacity because the weighted blend requires it; the user is
  told, and UI code can disable the unsupported options by querying the
  capabilities.

UI: `PointCloudPropertyPanel` (the only panel that owns point-cloud
shape/opacity; `SettingsPanel` EDL opacity is untouched) now asks the renderer
capability API. In HQ it:

- disables SQUARE/PARABOLOID shape buttons, leaves CIRCLE enabled, marks the
  effective circle selection, and shows a HQ-only explanation;
- disables the opacity slider, displays the effective 100%, and explains that
  HQ renders full opacity;
- uses `viewer.hqRenderer.supportsPointShape/supportsOpacity` when the renderer
  exists and falls back to `HQSplatRenderer.isPointShapeSupported` /
  `isOpacitySupported` on the same static capability table. No UI path reports a
  shape/opacity the renderer cannot honour, and disabled buttons cannot write
  material state.

Pixel assertion: `tests/browser/rendering-attrs.spec.ts` renders HQ COPC with
circle/full opacity, then switches to square/0.5 and asserts both warnings are
emitted, capability queries return false for square/partial opacity, and the
supported circle/full-opacity frame still renders points. Focused jsdom test:
`tests/react/pointcloud-property-panel-hq.test.tsx` asserts disabled/marked
controls in HQ, live-renderer capability precedence, and unchanged controls
outside HQ.

## R13 normals/extras

Metadata → attribute table → decoder → worker message → BufferAttribute →
shader/material chain:

- `src/core/loader/attributeMapping.ts` maps real EPT schema dimensions and
  LAS/COPC header formats (including extra bytes) to renderer names. EPT/COPC
  no longer hard-code a fixed attribute list that drops `NormalX/Y/Z`,
  `OriginId`, `ScanAngleRank`, `UserData`, `GpsTime`, etc.
- `decodeEpt` and `decodeEptLazChunk` emit `normal` (3 floats), raw extra
  dimension buffers with ranges, GPS time and its range.
- `applyDecodedAttributes` uploads them with `potree` range/offset metadata and
  only when the attribute is declared, so a payload without GPS/normals does
  not gain a phantom buffer.
- `attributesFromLasHeader` adds `normal` when extra bytes contain
  `NormalX/Y/Z`; the standard EPT/COPC loaders set the shader `normal`
  attribute.
- One capability pair in `src/core/loader/PointAttributes.ts` is shared by the
  EPT/COPC mapping (`byName.keys()` and extra-byte names),
  `PointAttributes.hasNormals()`, the toolbar `supportsDisplayAttribute` guard
  and the property panel's `supportsMode('normal')`:
  `hasNormalAttribute(names)` accepts `normal`, legacy packed names in any case
  (`NORMAL`, `NORMAL_FLOATS`, `NORMAL_OCT16`, `NORMAL_SPHEREMAPPED`), and a
  complete `NormalX/Y/Z` triplet; a partial triplet is not a normal source.
  `pointCloudHasNormals(cloud)` reads the declared table via `getAttributes()`
  and falls back to point-attribute probes. Both toolbars therefore enable
  Normals for the same clouds, including EPT/COPC lowercase `normal` and the
  lion `NORMAL_SPHEREMAPPED` / `NORMAL_OCT16` fixtures.
- Viewer material selection resolves legacy normal sources
  (`NORMAL_OCT16`, `NORMAL_SPHEREMAPPED`, `NORMAL_FLOATS`, `NormalX`) to the
  shader's `normal` attribute, so the real `lion_takanawa_normals` fixture is
  selectable.

Real-fixture evidence:

- EPT binary `0-0-0-0.bin`: decoded `OriginId` equals the raw DataView uint32
  at the schema-derived offset for the first two records; range recorded in the
  attribute table and `BufferAttribute.potree`.
- EPT laszip `0-0-0-0.laz` (LAS 1.2 + ExtraBytes OriginId): decoded `OriginId`
  equals `Las.View.getter('OriginId')(0)`.
- `supportsDisplayAttribute` is exercised with actual mapping outputs: the real
  EPT `ept.json` schema (no normals), that schema plus `NormalX/Y/Z` (maps to
  lowercase `normal`), the real COPC header/extra bytes, those extra bytes plus
  `NormalX/Y/Z`, and the real legacy POC `lion_takanawa_normals` table.
- React tests assert the property panel and floating toolbar agree: Normals is
  enabled for the real lion `NORMAL_SPHEREMAPPED` and `NORMAL_OCT16` tables and
  a declared `NormalX/Y/Z` triplet, and disabled for the real EPT schema with
  no normal source.
- `lion_takanawa_normals`: decoded `NORMAL_OCT16` vectors are non-zero and
  unit length for 1000 sampled real points; browser spec asserts normal mode
  renders a distinct shaded frame.

No repo dataset carries EPT/COPC normals: only the Potree 1.x
`lion_takanawa_normals` fixture has real normals. The generic EPT/COPC normal
path is implemented and unit-tested through the real extra-byte mapping, but
there is no EPT/COPC fixture with `NormalX/Y/Z` to pixel-assert.

## R14 GPS time

- LAS legacy decoder now reads the GPS double for point formats 1 and 3 at
  offset 20 and emits it; formats 0/2 emit no `gpsTime`/range.
- EPT/COPC LAZ decoder emits `gpsTime` + `gpsMeta` when the LAS header carries
  `GpsTime` (format 6-8 / 1 / 3), including LAS 1.4 format 7 EPT data whose
  `ept.json` schema omits it.
- Nodes store GPS as `absolute - nodeMin` in float32 plus
  `potree = { offset: nodeMin, scale: 1 }`; the declared attribute range is the
  absolute float64 range. `PointCloudMaterial` declares `uGpsScale`/`uGpsOffset`
  defaults, and `PotreeRenderer` computes them from the buffer metadata and
  dataset range, then normalizes `uFilterGPSTimeClipRange` the same way.
- LAS static attributes no longer declare `gps-time` before the header format
  is known; `ensureLasAttributes` adds it only for formats that carry it.

Fixture evidence: the in-repo lion COPC and EPT LAS 1.4 files declare a
`GpsTime` column but store zeros for every point. That is asserted, and the
decoder precision is tested with known float64 source records:

- EPT binary `GpsTime` float64 schema values
  `[1234567890.123456, 1234567890.124456, 1234567890.125456]` decode to range
  `[1234567890.123456, 1234567890.125456]`, relative buffer
  `[0, 0.001, 0.002]`, and reconstruct the absolute values within `1e-4`.
- legacy LAS format 3 record doubles `[1234567890.123456,
  1234567890.124456]` produce GPS range of size `0.001`, relative buffer
  `[0, 0.001]`, and RGB read from its own offset.
- LAS 1.4 format 7 EPT header is decoded through the independent `copc`
  `Las.View`; the zero-filled column is asserted, and the loader adds the
  `gps-time` attribute from the header even though `ept.json` omits it.

## R15/R11 filters and missing attributes

- Filter `#define`s are derived from the geometry that is actually loaded
  (`filterDefines`), not from `root.isLoaded()` or the declared table. Modern
  (`returnNumber`, `numberOfReturns`, `pointSourceId`) and legacy
  (`return number`, `number of returns`, `source id`) names both enable the
  same capability. Multiple clouds keep separate materials/shaders; material
  or range changes are re-applied every draw.
- The classification LUT cull in `pointcloud.vert` is guarded by
  `#define has_classification`. A cloud without a bound `classification`
  attribute no longer samples an unbound attribute (generic value 0) and
  culls itself when class 0 is hidden.
- Extra attributes use the same normalization helper; missing metadata falls
  back to the legacy `initialRange` formula.

Pixel/membership evidence: browser spec computes the real GPS/return-number
ranges and point membership from loaded buffers, sets a filter outside the
range (expects background only), resets (expects points again), and loads the
real `lion_takanawa_normals` cloud (no classification attribute), hides class
0, and asserts points remain.

## Verification

Run in the shared worktree:

```text
npx tsc --noEmit
  PASS (exit 0)

npx oxlint <touched src files>
  PASS (exit 0)

npx vitest run tests/core/attributes.test.ts tests/core/loaders.test.ts \
  tests/workers/ept.test.ts tests/workers/las.test.ts tests/workers/laz.test.ts \
  tests/core/material-defines.test.ts tests/core/classification.test.ts \
  tests/core/hqsplat-lifecycle.test.ts tests/react/pointcloud-property-panel-hq.test.tsx \
  tests/react/floating-toolbar-attributes.test.ts \
  tests/react/pointcloud-property-panel-normals.test.tsx
  11 files / 53 tests passed

npm run build
  PASS (dist built)

npx playwright test -c tests/browser/playwright.config.ts \
  tests/browser/rendering-attrs.spec.ts
  6 tests passed (42.0s), SwiftShader WebGL 2
```

The browser run covered: GPS mode + zero-valued GPS filter membership; return
number filter culling and reset; a real cloud without classification surviving
hidden class 0; real Potree normals shading; EPT binary `OriginId` extra
attribute; and HQ circle/full-opacity rendering with square/partial-opacity
capability warnings.

## Remaining blockers / limits

- No EPT/COPC real fixture with normals (only the Potree 1.x normals cloud), so
  the EPT/COPC normal pixel assertion has no source data.
- No in-repo dataset stores non-zero GPS times; precision is verified with
  known record values, and the browser assertion uses the real zero-filled
  fixture for filter membership rather than a fabricated point cloud.
- None for the panel change; HQ shape/opacity now follow the renderer
  capability API and the focused test covers disabled/marked/effective states.
