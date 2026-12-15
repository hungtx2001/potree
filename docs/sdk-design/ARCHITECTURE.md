# SDK Architecture

Baseline: `a0566ff1`. Goal: a commercially distributable point-cloud/GIS SDK with a stable
open core, optional paid modules, and no performance or API regression.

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

## 3. Target module boundaries

```
┌────────────────────────────────────────────────────────────────────┐
│ @brand/potree            (open, BSD-2)                             │
│  .        viewer + UI facade                                       │
│  /core    engine, loaders, tools, renderers (three peer)           │
│  /react   React UI (react peer)                                    │
│  /cesium  Cesium camera adapter (cesium peer)                      │
│  /css     scoped stylesheet                                        │
│  resources/ icons, textures, translations, workers                 │
└───────────────┬────────────────────────────────────────────────────┘
                │ imports (one-way)
┌───────────────▼────────────────────────────────────────────────────┐
│ @brand/pro               (proprietary, licensed)                   │
│  registers an EntitlementProvider and feature packs at init        │
│  - HQ splat pack, advanced analysis/export, project persistence    │
│  - GIS importers (GeoPackage/Shapefile), 360/oriented imagery      │
└───────────────┬────────────────────────────────────────────────────┘
                │ optional
┌───────────────▼────────────────────────────────────────────────────┐
│ @brand/enterprise        (private / on-prem)                       │
│  license service client, offline activation tooling, SSO/audit,    │
│  floating-seat leases, custom format adapters, white-label         │
└────────────────────────────────────────────────────────────────────┘
```

### Rules

- `core` **never** imports `pro`, `enterprise`, or license verification code.
- `pro` depends on `core`, not the reverse. No circular package graph.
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
4. Publish `@brand/potree` and `@brand/pro` together; keep subpath import compatibility.
5. Consumer tests must compile/run against the tarball with and without `pro` installed.

## 9. Data Conversion & Processing pillar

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

## 10. Open architecture questions (require approval)

- Final brand/scope name (blocks package rename, not code).
- Which modules move to `pro` (see entitlement table; gating decisions are product decisions).
- Where the license server runs (SaaS vs. customer-hosted) and whether air-gapped activation
  is a launch requirement.
- Whether the open core continues to track upstream Potree, or becomes the sole upstream.
