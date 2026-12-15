# Feature Entitlements

Status: **PROPOSED**. Pricing and tier assignment are not approved (2026-12-15: "chưa chốt
pricing hoặc feature tiers; không mặc định Community bao gồm toàn bộ Viewer"). This document
is the candidate matrix; commercial reasoning and the anti-gating rules are in
`38-COMMERCIAL-BOUNDARIES.md`. Nothing here is implemented.

Input: the 71-row functional coverage matrix (`docs/functional-audit/tool-coverage-matrix.md`,
70 PASS / 1 PARTIAL at this baseline) plus non-tool capabilities that already exist in the
public API (exporters, imagery, GIS loaders, animation, Cesium adapter).

Two rules shape this design:

1. **No license checks in hot paths.** Checks happen at public-API/tool activation only.
2. **Community must remain a credible product.** Core viewing, navigation, measurement,
   clipping and scene management stay free; gating them would break the Potree parity that
   the functional audit just proved.

## 1. Capability registry

```ts
// stable, namespaced ids; never renamed, only added/deprecated
type CapabilityId =
  | 'render.hq'
  | 'analysis.profile.export'
  | 'project.persistence'
  | 'io.geopackage'
  | 'imagery.360'
  | 'camera.cesium'
  | 'camera.animation'
  | 'presentation.pov';
```

Registry rules:

- One typed manifest in `core` (ids + human labels + tier defaults). UI reads labels from it
  so disabled controls can explain *why*.
- `pro` registers a provider that answers `has()` from a verified license snapshot.
- Unknown id → `false` in production, throw in development.
- Additions require a matrix row and a test; deletion/rename is a breaking change.
- Capability ids appear in license claims (`ent: [...]`), so they are a public contract.

## 2. Enforcement points (exhaustive list)

| Layer | Where | What is checked |
|---|---|---|
| Viewer API | `Viewer.setQuality('hq')`, renderer selection | `render.hq` |
| Viewer API | `saveProject` / `loadProject` | `project.persistence` |
| Viewer API | `viewer.attachCesium(...)` / `@visoraq/sdk/cesium` bootstrap | `camera.cesium` |
| Tools | tool activation (`startTool`, toolbar handler) | tool's capability, if any |
| Exporters | `Exporters.*` and profile export call | `analysis.export.*` |
| Loaders | `loadPointCloud` when URL/format is a pro format | `io.*` |
| React | `useEntitlement(cap)` for disabled state + tooltip | display only, no data path |

Explicitly **not** allowed: checks in `updateVisibility`, `Potree_update_visibility`,
`WorkerPool`, decode workers, shader/uniform updates, camera updates, React state fed by
camera frames.

## 3. Tier assignment (proposal — requires product approval)

### Community (PROPOSED) — everything currently verified

| Domain | IDs |
|---|---|
| Measurement suite | M01–M08 (point, distance, area, circle, height, angle, azimuth, clear) |
| Volume/clipping (manual) | V01–V12; M09 sphere volume |
| Navigation/camera | N01–N07 (orbit, earth, flight, helicopter, fit, presets, proj) |
| Rendering core | R01–R05, R07–R12, R14–R16 (size, budget, shape, sizing, EDL, background, RGB, elevation, intensity, classification, return number, GPS time, filters, extra shading) |
| Scene & interaction | S01–S05 (tree, inspector, selection, transform, delete) |
| Annotations (basic) | A01–A04 (create, edit, remove, visibility) |
| Lifecycle | C01–C05 (project drop without advanced persistence, no-cloud, rapid switching, destroy, consumer tarball) |
| Formats | Potree 1.x/2.0, EPT, COPC, LAS/LAZ decoding, 3D Tiles? (absent) |

Rationale: this is the evaluated baseline and the migration path for existing Potree users.
Charging for measurement or clipping would make the free tier non-credible.

### Professional (PROPOSED, licensed)

| Capability | IDs / API | Why paid |
|---|---|---|
| HQ splat renderer | R06 | specialized two-pass pipeline, GPU cost, quality differentiator |
| Profile analysis + export | P01–P06 (keep P01–P03 evaluable? see note) | field-production workflow |
| Project persistence with clips/measurements | V13, `saveProject`/`loadProject` | multi-session production workflow |
| Exporters | GeoJSON/CSV/DXF/LAS (`Exporters`) | data-delivery value |
| GIS importers | GeoPackage, Shapefile loaders | enterprise data onboarding, optional heavy peers |
| Camera animation / path fly-through | N08, `AnimationPath`/`PathAnimation` | presentation workflow |
| POV presentation | A05–A06 | presentation workflow |
| Cesium camera sync | N09, `/cesium` adapter | GIS integration differentiator |
| 360 / oriented imagery | `Images360`, `OrientedImages` | specialized visualization |
| Multi-cloud advanced batch ops (future) | API | producers, not viewers |

Note on profiles: creating and viewing a profile can remain Community (it is a legacy Potree
tool and cheap to run); gate **export** and **project persistence** instead. This avoids a
"view-only cripple" while still reserving production output for Pro. Final split is a product
decision; the matrix must be updated before implementation.

### Enterprise (PROPOSED)

Not part of the 71-tool matrix; these are services and deployment controls:

- on-prem license service, air-gapped activation, floating seats;
- SSO/SAML, audit log export, usage reporting;
- custom format adapters, white-label branding, SLA/support;
- dedicated build registry and long-term support branches.

## 4. UI behavior for denied capabilities

- Control stays visible, disabled, with reason: "Requires Professional — <capability label>".
- Tool activation via API throws `EntitlementError` with a stable `code` and `capability`.
- Already-created content remains visible/usable: e.g. an expired license must not hide
  measurements or break rendering.
- No silent quality reduction and no "trial watermark in the render loop"; trial state is
  surfaced in UI and, if desired, a DOM watermark outside WebGL.

## 5. Trial and evaluation

- Trial token = normal signed token with `trial: true`, 14–30 day `exp`, full Pro `ent`.
- No separate code path: same provider, same checks.
- Optional telemetry (opt-in) counts sessions, never pixels or datasets.

## 6. Generated parity tests

- A unit test enumerates the capability manifest and asserts every id maps to a tier and has a
  label.
- A matrix test asserts every gated tool ID in `tool-coverage-matrix.md` exists in the
  manifest (prevents silent gating drift).
- E2E with a **test-only keypair**: community run, valid pro token, expired token, revoked
  token, wrong-domain token, tampered payload. Test keys never ship.
- Performance guard: entitlement lookup benchmark (< 100 ns) and an assertion that no
  entitlement call occurs during a 60-frame camera run (instrumented provider).

## 7. Anti-patterns rejected

- Per-feature `if (licensed)` scattered through renderer/tool code.
- Fetching license state from a server per session step or per frame.
- Hiding paid code inside the open bundle behind `if (false)`.
- Removing features from the open tier without a documented migration and matrix update.
- Enforcing on the worker side (workers are duplicated and trivially replaceable).

## 8. Approval gates

1. Confirm the Pro list above, specifically: profiles (export-only vs. whole feature),
   Cesium, GIS importers, and POV.
2. Confirm trial length and whether evaluation watermark is DOM-based.
3. Confirm the capability id namespace and that ids are stable public contract.
4. Decide whether map adapters are entitled at all. Candidate ids
   (`map.adapter.cesium`, `map.adapter.maplibre`, `map.adapter.openlayers`) are PROPOSED and
   must not be added to the registry before this decision; gating an adapter that a consumer
   already installed is a breaking change.
