# SDK Architecture

Baseline: `c066786d`. Goal: a commercially distributable point-cloud/GIS SDK with a stable
open core, optional paid modules, and no performance or API regression.

Brand decision (approved 2026-12-15): **VisoraQ** is the brand for the whole ecosystem, not
only the commercial SDK. The repository is still `hungtx2001/potree`; no repo, package or npm
scope rename happens before the migration gate in `37-REPOSITORY-MIGRATION.md`. Potree
upstream copyright, attribution and BSD-2-Clause obligations are unchanged.

## 1. Current shape (measured)

- One ESM-only package, `@hungtx2001/potree@2.0.0-alpha.1`, 3.9 MB tarball / 7.6 MB unpacked
  / 352 files.
- Subpath entries built from `vite.config.js`: `.` (`src/index.ts`), `./core`, `./react`,
  `./cesium`, `./css`, plus three standalone worker entries.
- Peers: `three` (required), `react`/`react-dom`, `cesium`, `@ngageoint/geopackage`,
  `sql.js` (optional). Shipped dependencies are small and permissive.
- Runtime resources resolved through `resolveResourceUrl` (`src/core/runtime/resources.ts`)
  with a configurable base; workers and laz-perf/zstd WASM are inlined into worker chunks.
- Engine is DOM-free: `src/core/index.ts` says "100% Headless - Zero jQuery, Zero DOM
  coupling"; the `Viewer` and React UI live above it.

Layering today is already close to the target:

```
core (three only)  ←  viewer (DOM/WebGL host)  ←  react (UI)  ←  consumer app
        ↑                    ↑
   workers/loaders       cesium adapter (peer)
```

The main problem for commercialization is not layering, it is that **there is no seam for
paid capabilities**: every feature is imported by the same package and enabled
unconditionally.

## 2. Non-negotiable invariants

These are already-accepted properties and must survive the SDK split:

1. Zero license/entitlement work inside `updateVisibility`, LOD traversal, render loops,
   worker hot paths, or per-frame React state.
2. `three`, `react`, `cesium` remain **peer dependencies** — never bundled, never duplicated.
3. ESM-only, tree-shakeable subpath entries; no import-time side effects from the root entry.
4. Assets keep working through `resolveResourceUrl`, subpath deploys, custom base URL, CDN.
5. Public API and TypeScript declarations stay compatible; consumer tarball tests must keep
   passing.
6. No feature removal to make a tier look different; gating is a license decision, not a
   code-deletion decision.
7. **No silent geospatial inference.** A CRS, vertical datum or height interpretation is
   never guessed from bounds, file names or the first asset (`31-GEOSPATIAL-CORE.md`).
8. **Heights are policy, not numbers.** Every ellipsoidal↔scene height conversion goes
   through a `SpatialFrame`; no code path may treat a scene `z` as an ellipsoidal height
   (`32-CAMERA-SYNCHRONIZATION.md` D3).
9. **No projection work per frame.** proj4/CRS transforms are precomputed or cached; the
   per-frame camera path is allocation-free and proj4-free.
10. **Layer identity is stable.** UI and tools reference `layerId`, never array index or
    display name (`34-LAYER-MANAGER.md`).

## 3. Target module boundaries

```
┌────────────────────────────────────────────────────────────────────┐
│ @visoraq/sdk             (private repo visoraq-sdk; open-core dirs)│
│  .          viewer + UI facade                                     │
│  /core      engine, loaders, tools, renderers (three peer)         │
│  /geospatial CrsRegistry, SpatialFrame, CoordinateTransform        │
│  /layers    unified LayerManager + manifest handoff                │
│  /react     React UI (react peer)                                  │
│  /cesium    Cesium map adapter (cesium peer)  ── first adapter     │
│  /maplibre  MapLibre adapter (peer, planned)                       │
│  /openlayers OpenLayers adapter (peer, planned)                    │
│  /css       scoped stylesheet                                      │
│  resources/ icons, textures, translations, workers                 │
└───────────────┬────────────────────────────────────────────────────┘
                │ imports (one-way)
┌───────────────▼────────────────────────────────────────────────────┐
│ @visoraq/pro             (proprietary, licensed)                   │
│  registers an EntitlementProvider and feature packs at init        │
│  - HQ splat pack, advanced analysis/export, project persistence    │
│  - GIS importers (GeoPackage/Shapefile), 360/oriented imagery      │
└───────────────┬────────────────────────────────────────────────────┘
                │ optional
┌───────────────▼────────────────────────────────────────────────────┐
│ @visoraq/platform        (private / on-prem)                       │
│  license service client, offline activation tooling, SSO/audit,    │
│  floating-seat leases, project hosting, white-label                │
└────────────────────────────────────────────────────────────────────┘
```

`@visoraq/sdk`, `@visoraq/pipeline` and `@visoraq/platform` are repository names first and
package names later; the package scope is not published yet (`37-REPOSITORY-MIGRATION.md`).
Map adapters are subpath entries inside the SDK repository, not separate published packages,
until a second adapter ships.

### Rules

- `core` **never** imports `pro`, `platform`, or license verification code.
- `pro` depends on `core`, not the reverse. No circular package graph.
- `geospatial` and `layers` are core subpaths: they must stay DOM-free, adapter-free and
  React-free. Adapters depend on them, never the reverse.
- `EntitlementProvider` is an interface defined in `core`; the default implementation is
  "community defaults". `pro` installs a provider that answers from a verified license.
- Only the **viewer/UI layer and public API boundaries** consult entitlements. Engine modules
  stay capability-agnostic.

## 4. Entitlement seam (no hot-path cost)

```ts
// src/core/entitlements/types.ts (future)
export type CapabilityId = string;            // stable, namespaced

export interface EntitlementProvider {
  /** Snapshot; must be synchronous and O(1). */
  has(cap: CapabilityId): boolean;
  /** Cached license state for UI display; never called per frame. */
  state(): { tier: 'community' | 'pro' | 'enterprise'; expiresAt?: number };
}

export interface Entitlements {
  provider: EntitlementProvider;
  require(cap: CapabilityId): void;           // throws EntitlementError
}
```

- `setEntitlementProvider()` is called once at application bootstrap.
- `has()` reads an immutable `Set<string>` snapshot; 0 allocations, no crypto.
- Enforcement is a synchronous boolean at:
  - tool activation (`Viewer.startTool`, toolbar handlers),
  - public API entry points (`loadPointCloud` format gates, exporters, project save/load,
    Cesium attach),
  - React hook `useEntitlement(cap)` for UI state only.
- **Never** in `updateVisibility`, `Potree_update_visibility`, `WorkerPool`, loaders, shaders,
  materials, or camera updates.
- Denied calls throw a typed `EntitlementError` and the UI disables the control with a reason;
  rendering and previously loaded data are unaffected.

## 5. Failure and degradation policy

| Situation | Behavior |
|---|---|
| No license | Community tier; pro controls disabled with reason |
| Expired / invalid token | Community tier at next bootstrap; warning event; no crash |
| Revoked while running | Current session continues until grace expires (see LICENSE-SYSTEM) |
| License server unreachable | Cached lease honored up to `max_offline_days`; after that, pro modules degrade |
| Tampered payload | Signature check fails → community tier |
| Unknown capability id | `has()` returns false, logs once in dev |

UI surfaces capability state through the existing property-panel patterns (disabled control +
explanatory text), not by hiding the feature without explanation.

## 6. Code-organization constraints

- Paid features must live in modules that are **not imported** by open entries, otherwise
  tree-shaking cannot remove them and users can call them directly.
- Shared primitives (types, measurement math, resource resolution) stay in `core`; paid
  modules re-use them instead of forking code.
- No dynamic `import()` inside render/upload paths. Pro packs are imported at bootstrap or on
  first explicit user action, and the resulting promise is UI-blocking only for that action.
- Keep worker entry points stable; wrappers that add entitlement checks belong on the main
  thread, never inside workers.

## 7. What must *not* be split

Splitting the engine itself (LOD, octree, loaders, renderers, workers) into separate published
packages would increase install complexity, risk peer-version drift, and complicate the
already-verified worker WASM inlining. The paid boundary is **feature packs**, not engine
subsystems.

## 8. Migration path from today's package

1. Add `entitlements` types + a community provider to `core` (no behavior change; all
   capabilities allowed).
2. Add capability ids and UI awareness behind the provider; tests assert community parity.
3. Move selected modules (see `FEATURE-ENTITLEMENTS.md`) into the proprietary package; open
   package keeps a typed error + disabled UI.
4. Publish `@visoraq/sdk` and `@visoraq/pro` together; keep subpath import compatibility.
5. Consumer tests must compile/run against the tarball with and without `pro` installed.

## 9. Geospatial, Map Adapter & Layer pillars

Three designs extend the engine without touching it. All are design-stage; none is
implemented.

| Pillar | Contract | Design |
|---|---|---|
| Geospatial Core | `CrsRegistry`, immutable `SpatialFrame`, `CoordinateTransform`; scene frame = CRS minus anchor, float64 in JS / float32 in buffers | `31-GEOSPATIAL-CORE.md` |
| Camera synchronization | explicit pivot; radius = `|eye − pivot|`; every height through `SpatialFrame`; per-cloud frame; typed `syncState` | `32-CAMERA-SYNCHRONIZATION.md` |
| Map adapters | `MapAdapter` interface; Cesium is adapter #1, MapLibre/OpenLayers next; one owner of the frame clock; `requestRender(reason)` | `33-MAP-ADAPTER-ARCHITECTURE.md` |
| Layers | one `Layer` model + `LayerManager` store; manifest v1 is the only conversion handoff; per-layer visible/opacity/order | `34-LAYER-MANAGER.md` |
| Terrain & imagery | independent layers, declared CRS + vertical datum, no paid-service requirement | `35-TERRAIN-IMAGERY.md` |
| Multi-view | N views over one scene, per-view camera, refcounted GPU resources | `36-MULTI-VIEW.md` |

Boundaries:

- The engine never knows which map engine is attached. Adapters receive a camera frame and an
  input-ownership lease; they do not own LOD, streaming or rendering.
- Adapters are optional peers: importing `/core` must not pull Cesium, MapLibre or
  OpenLayers code.
- `MapAdapter` capability flags are declared, not probed at runtime per frame. Unsupported
  combinations produce a typed state and a UI reason, never a crash or a silent no-op.
- The Layer Manager emits no per-frame notifications; React subscribes with selectors.
- A `crs: 'local'` dataset is first-class: viewing, measurement, clipping, profiling and
  local export keep working. Only operations that genuinely need georeferencing refuse it
  with a typed `TransformError`: geographic reprojection, globe/Cesium placement, camera
  synchronization, terrain alignment, and georeferenced analyses
  (`31-GEOSPATIAL-CORE.md` §1).

Root-cause status: `32-...` and `research/camera-sync-rootcause.md` record code-confirmed
defects (radius = ellipsoidal height, `syncToCesium` height misuse, one global projection).
Those are **not** fixed: the fix design is approved for a later work order and has no test
evidence yet. Do not describe camera sync as CRS-correct until the acceptance gate in
`32-...` §12 passes.

## 10. Data Conversion & Processing pillar

The pipeline is a peer pillar, not a viewer feature. It owns raw → validated → optimized dataset
plus manifest; the engine only consumes optimized formats.

```
@visoraq/convert        (Node): adapter registry, job runner, manifest writer
@visoraq/convert-cli    local CLI/batch; @visoraq/convert-svc self-hosted Docker + job API
external tools          PDAL, GDAL/PROJ, PotreeConverter, Entwine/Untwine, CTB, Tippecanoe,
                        IfcOpenShell — subprocess/container, never linked into the BSD-2 SDK
```

Hard boundaries:
- The open SDK (`@visoraq/potree`) has **zero** converter dependency and no Node requirement.
- Conversion code never imports `three`, the viewer, React, or Cesium.
- GPL/AGPL/LGPL tools are isolated by process/container; distribution obligations are per mode
  (`30-CONVERTER-LICENSE-AUDIT.md`).
- The only handoff to the Layer Manager is the validated Dataset Manifest
  (`28-DATASET-MANIFEST.md`).

Full design: `21-DATA-CONVERSION-ARCHITECTURE.md` through `30-CONVERTER-LICENSE-AUDIT.md`.

## 11. Decisions and remaining open questions

Approved 2026-12-15 (see `37-REPOSITORY-MIGRATION.md`, `38-COMMERCIAL-BOUNDARIES.md`):

| Decision | Value |
|---|---|
| Brand | VisoraQ for the whole ecosystem; Potree attribution kept |
| Repository topology | hybrid monorepo: `visoraq-sdk`, `visoraq-pipeline`, `visoraq-platform` (later) |
| Open-source publication | undecided; no publish in this phase; private repo does not change upstream licensing |
| CRS policy | support local Cartesian **and** georeferenced; never infer; local is explicit (`crs: 'local'`) and refuses only reprojection/globe/camera-sync/terrain/georeferenced-analysis operations; an unresolvable declared CRS is `crs_unsupported`, never downgraded to local |
| Vertical datum | explicit field; mismatch is an error, never guessed |
| GPL/LGPL | permissive first; subprocess/container is **not** automatic compliance; audit per delivery mode |
| Pipeline packaging | local CLI, self-hosted service, Docker; local/self-hosted-first; never in the browser SDK |
| License server | self-hosted direction; not implemented |
| Pricing / tiers | not decided; all tier tables are PROPOSED |

Still open:

- Which capabilities move to a paid package, and the open-source scope of `visoraq-sdk`.
- Whether the manifest schema/validator is open (recommendation: open).
- License server operational model details (air-gapped, floating seats, SSO scope).
- Upstream sync cadence after the private migration (recommendation: quarterly diff).
- Second map adapter choice and order (MapLibre vs. OpenLayers) after Cesium.
