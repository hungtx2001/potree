# Implementation Roadmap

Everything below is **design-stage**. No production code, package rename, license change, or
publish happens until the architecture is approved.

## 0. Approval gates

Approved 2026-12-15:

| Gate | Decision |
|---|---|
| Brand | VisoraQ for the whole ecosystem; Potree attribution kept |
| Repository topology | hybrid monorepo: `visoraq-sdk`, `visoraq-pipeline`, `visoraq-platform` |
| CRS policy | local Cartesian **and** georeferenced; never infer; refuse only geo-required operations |
| Vertical datum | explicit; mismatch is an error |
| GPL/LGPL | permissive first; per-delivery-mode audit; subprocess ≠ compliance |
| Pipeline packaging | local CLI / self-hosted service / Docker; local-first; never in the SDK |
| License server | self-hosted direction; not implemented |

Still open (blocks only the listed work):

| Gate | Blocks |
|---|---|
| npm scope + package rename | migration step 8, publish |
| Pro feature list / pricing / tiers | module moves, entitlement ids, `38-...` finalisation |
| Open-source scope of `visoraq-sdk` | publication only, not architecture |
| Profile policy (P01–P03 free vs paid) | entitlement table |
| CLA adoption | external contributions |
| License server deployment details | Phase 2/4 activation design |

## Phase 0 — Compliance & release hygiene (≈1 week)

**Goal:** every artifact we already ship is legally clean.

Deliverables:
- `THIRD-PARTY-NOTICES.md` generated from the lockfile + vendored components (laz-perf,
  brotli, zstd, shapefile family, copc, tween, i18next, json5, proj4); added to `files`.
- Apache-2.0 / MIT / BSD-3 license texts for inlined WASM and vendored decoder code.
- Replace or license `resources/brick_pavement.jpg`; document skybox provenance.
- License policy script + CycloneDX SBOM in CI.
- `NOTICE` and `AUTHORS`; README attribution wording.
- Trademark/branding review; no rename yet.

Exit criteria: `npm pack` contains notices; CI fails on a disallowed license; legal review
signed off on the audit.

## Phase 1 — Entitlement seam (≈2 weeks)

**Goal:** introduce the capability boundary with **zero behavior change**.

Work:
- `src/core/entitlements/` types + community provider (all capabilities enabled by default).
- Typed capability manifest generated from one source of truth, with labels and tiers.
- `Viewer`/tool/export/integration entry points call `has()`/`require()` behind the provider.
- `useEntitlement(cap)` hook for disabled-state UI with reason text.
- Instrumented-provider regression test: zero calls during a 60-frame camera run.
- Benchmark: `has()` lookup allocation-free.

Exit criteria: full existing suite green (unit, browser E2E, consumer matrix); no measurable
bundle or frame-time change; matrix unchanged.

## Phase 2 — License verification (≈3 weeks, parallel with server work)

**Goal:** offline-verifiable signed tokens and a minimal activation service.

Work:
- `verifyLicense` with Ed25519 (`@noble/ed25519`), token parser, claims validation, domain
  matching, clock-rollback handling, revocation list client.
- Test-keypair fixtures; negative tests: malformed, tampered, expired, `nbf` in future,
  unknown `kid`, wrong domain, revoked, rollback, oversized token.
- Activation/refresh client with strict timeouts and no retry storms; cache in
  sessionStorage/IndexedDB; `lastSeen` monotonic.
- License server skeleton: `/v1/activate`, `/v1/refresh`, `/v1/revocations`, `/v1/keys`,
  `/v1/deactivate`; KMS-backed signing; audit log.
- Document token format and operational runbook.

Exit criteria: 100 % offline pro unlock with a valid token; all negative cases degrade to
community without console errors; verification ≤ 5 ms measured on the reference VPS (record
the number, do not assume).

## Phase 3 — Pro package extraction (≈4–6 weeks)

**Goal:** move selected features out of the open package and gate them.

Candidate moves (final list pending approval):
- HQ splat renderer (`R06`) and its settings surface;
- exporters (GeoJSON/CSV/DXF/LAS) and profile export;
- project save/load (`V13`, `saveProject`/`loadProject`);
- camera animation (`N08`, `AnimationPath`/`PathAnimation`) and POV (`A05`/`A06`);
- Cesium adapter (`N09`, `/cesium` entry);
- 360/oriented imagery;
- GeoPackage/Shapefile loaders with their optional peers.

Work:
- New private package with `installPro()` registering the provider; explicit entry points.
- Open package keeps typed errors + disabled UI with reason; no dead code left behind.
- `peerDependencies` on the core package; lockstep versions.
- E2E with test keypair: community (disabled), valid pro (works), expired, revoked,
  wrong-domain, tampered.
- Consumer matrix run both with and without `pro` installed.
- Docs: install, activation, offline file, error codes, capability matrix.

Exit criteria: open package contains no pro implementation; community behavior identical to
today for free features; pro E2E passes; no duplicate `three`/`react`; bundle budget met.

## Phase 4 — Enterprise (≈4 weeks, after first Pro sale)

- On-prem license service image / offline activation flow.
- Floating-seat leases, SSO/SAML hooks, audit export.
- White-label build pipeline, dedicated registry, LTS branch.
- Custom format adapter SDK surface.

Exit criteria: one reference customer deployment on Windows + Linux; air-gapped activation
verified; support runbook.

## Phase 5 — Launch readiness (≈2 weeks)

- GPU acceptance on physical Windows PC (software WebGL does not count).
- `publint`, `attw`, tarball content assertions, SBOM/notices, freshness of docs examples.
- Security review of the verifier and activation endpoints; rate limits; TLS; key rotation
  drill.
- Marketing site/docs; deprecation notice for the alpha package.
- Publish (only after explicit user approval) and tag.

## Data pillar phases (D0–D6)

| Phase | Deliverable | Exit criteria |
|---|---|---|
| D0 (≈2 w) | Manifest v1 + adapter protocol + synthetic fixtures; license decision for GPL/LGPL tools | schema validated; one fake adapter runs end-to-end; no production formats claimed |
| D1 (≈4–6 w) | Point cloud: LAS/LAZ→COPC, →Potree; EPT via external Entwine/Untwine; E57/PLY/PCD/XYZ→LAS | control points, counts, attributes, precision pass; COPC/Potree load in viewer |
| D2 (≈4–6 w) | Raster/terrain: GeoTIFF→COG, XYZ/TMS, MBTiles/PMTiles, DEM→quantized mesh + `layer.json` | CesiumJS self-hosted terrain loads; nodata/overviews/vertical datum validated |
| D3 (≈2–3 w) | Vector: OGR conversions, GeoPackage, MVT/PMTiles; KML/DXF documented limits | feature/geometry/CRS/attribute checks pass; tiling losses recorded |
| D4 (≈4–6 w) | Mesh/BIM: OBJ/FBX/STL/PLY→glTF, mesh→3D Tiles, IFC→glTF + property sidecar | glTF validator + tileset load; preservation matrix honest; IFC subprocess isolation proven |
| D5 (≈4–6 w) | Self-hosted service: queue, sandbox, cgroups, storage, registry, cancellation/retry | untrusted upload fuzz suite passes; job survives restart; publish is atomic |
| D6 (≈3 w) | Correctness matrix, camera/terrain alignment, benchmarks, docs | control-point suite green; per-pipeline acceptance from `29-...`; no open P0 |

Ordering: D0 before any converter work. D1 and D2 can run in parallel after D0. D5 starts once
D1 has a real adapter to exercise. D4 does not block viewer release. The open SDK release does
not depend on D1–D5; the conversion product does.

## Geospatial foundation phases (G0–G5)

These come **before** any paid-feature extraction, because camera/CRS correctness is a
release-blocking quality issue, not a commercial one. Design: `31-...` to `36-...`.

| Phase | Deliverable | Exit criteria |
|---|---|---|
| G0 (≈1 w) | `CrsRegistry`, immutable `SpatialFrame`, `CoordinateTransform` in `core/geospatial`; adapter shim wrapping today's `CesiumProjection` | unit control points (EPSG:32632, axis order, units); no per-frame proj4; existing camera tests still green |
| G1 (≈1 w) | Explicit camera pivot; radius = `|eye − pivot|`; delete `_syncedRadius/_syncedPose`; heights through `SpatialFrame` | `32-...` U1–U4, B1–B3 pass; georeferenced fixture at 500 m anchor |
| G2 (≈1 w) | Per-cloud frame selection + `syncState` (`single-crs`/`multi-crs`/`local`) + `camera_sync_degraded` | multi-zone fixture; typed refusal for local scenes |
| G3 (≈2 w) | `Layer`/`LayerManager` store, manifest v1 handoff, per-layer opacity/visibility/order, selector API | `34-...` test matrix; 60-frame camera run emits zero subscription callbacks |
| G4 (≈2 w) | `MapAdapter` interface extracted from Cesium; input-ownership lease; `requestRender(reason)` | camera-cesium spec passes through the interface; no adapter import in `/core` |
| G5 (≈2–3 w) | Multi-view (split, ortho+perspective) with refcounted resources | `36-...` acceptance; no duplicate GPU upload for a shared dataset |

Deliberately deferred: second adapter (MapLibre/OpenLayers) — G4 only proves the seam; terrain
and 3D Tiles renderers wait for the pipeline's terrain output.

Ordering: G0–G2 are a correctness fix and must ship before any "camera sync is CRS-correct"
claim. G3–G5 can overlap with the conversion D-phases; neither blocks the other. G-phases
do not depend on the entitlement seam (Phase 1) and must not be delayed by pricing decisions.

## 1. Test plan summary

| Layer | What | Gate |
|---|---|---|
| Unit | token parser/claims/domain/rollback; manifest/tier mapping; provider lookup cost | required |
| Integration | activation client with mocked server; cache/expiry; revocation epoch | required |
| E2E browser | community/pro/trial/expired/revoked/domain/tamper with **test** keypair | required |
| Consumer | tarball Vite/React/Webpack/Next with and without `pro` | required |
| Performance | zero entitlement calls in 60-frame run; verifier ≤ 5 ms; bundle budgets | required |
| Security | key never in bundle; tokens rejected before parse blowups; XSS-safe errors | required |
| Conversion unit | manifest schema, adapter options, CRS policy, checksum, path safety | required |
| Conversion integration | PDAL/GDAL/CTB commands on fixtures; publish/registry; cancel/retry | required |
| Conversion correctness | control points, round-trip, bounds, attributes, vertical datum | required (`29-...`) |
| Conversion security | untrusted upload/archive fuzz, argv injection, resource exhaustion | required |
| Converter licenses | notices/SBOM per image; no GPL linked into SDK | required |

Test keypairs live in test fixtures only; a CI check asserts no private key material is in
`dist/`, `resources/`, or the tarball.

## 2. Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Gating breaks existing users | adoption loss | keep the free tier at today's verified feature set; migration notes |
| License checks creep into hot paths | FPS regression | instrumented provider test; code review rule |
| Two-repo drift | broken releases | core published first; pro CI runs against the published tarball |
| Asset license gap (texture) | legal | Phase 0 replacement |
| Upstream merge conflicts | maintenance | manual sync policy, quarterly diff |
| Browser Ed25519 support | verification failure | `@noble/ed25519`, not WebCrypto-only |
| Token leak/sharing | revenue | domain binding, leases, revocation, audit |
| Over-gating (per-feature micro-charging) | brand damage | narrow Pro list, no measurement/nav paywall |
| Wrong CRS/datum in conversion | dataset placed wrong; safety defect | explicit CRS/vertical fields; refuse only geo-required ops (`31-...`) |
| Camera sync radius/height conflation | wrong orbit pivot, wrong Cesium altitude on every georeferenced dataset | G0–G1 pivot + `SpatialFrame`; `32-...` acceptance gate |
| One global projection for N clouds | silent camera mismatch across zones/CRS | G2 per-cloud frame + `camera_sync_degraded` |
| Silent per-frame proj4 / alloc in camera path | FPS regression | G0 cache contract; allocation + proj4 spy tests |
| Multi-view duplicates GPU uploads | VRAM growth | G5 refcount by dataset digest |
| GPL/LGPL tool distribution | license exposure | subprocess/container policy; permissive default image |
| Converter output drift between versions | silent dataset changes | pin image digest; manifest converter version; regression fixtures |
| Browser/backend capability mismatch | user expectations | explicit format matrix + per-environment limits |
| Job sandbox escape / resource exhaustion | host compromise/DoS | rootless containers, cgroups, no network, argv arrays, archive limits |

## 3. Explicit non-goals for this phase

- No production code changes, package rename, license change, or publish.
- No engine refactor or renderer rewrite.
- No repository migration, package rename or npm publish.
- No second map adapter implementation before G4 proves the `MapAdapter` seam.
- No change to the verified 70/71 functional status or the consumer matrix.
- No new documentation system; extend `docs/sdk-design/` only.

## 4. Recommended order

1. Phase 0 (compliance hygiene) — independent of everything.
2. G0 → G1 → G2 (geospatial + camera correctness) — quality gate, no product dependency.
3. G3 (Layer Manager) → G4 (adapter seam) → G5 (multi-view), overlapping Phase 1.
4. Phase 1 (entitlement seam) once the pro list is approved.
5. Phase 2 (license verification) after the deployment model is fixed.
6. D0–D1 for the conversion pillar in parallel with G3–G5.
7. Phase 3 (pro extraction) only after pricing/tiers and G4 are settled.
8. Phase 4/5 (enterprise, launch) last; physical-GPU acceptance is a hard gate.
