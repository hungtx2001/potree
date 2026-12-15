# Implementation Roadmap

Everything below is **design-stage**. No production code, package rename, license change, or
publish happens until the architecture is approved.

## 0. Approval gates (must resolve before Phase 1)

| Gate | Decision | Blocks |
|---|---|---|
| Brand + npm scope + repo names | marketing/legal | packaging, metadata, rename |
| Pro feature list | product | module moves, entitlement ids |
| Profile policy | product | whether P01–P03 stay Community and only export is paid |
| Cesium/GIS importers open or paid | product | peer graph, adoption strategy |
| License server: SaaS, customer-hosted, air-gapped | ops/legal | activation design, enterprise scope |
| CLA adoption | legal | contribution workflow |
| Pricing/seat model | business | claims (`seats`, floating) |
| CRS policy (never infer, vertical datum required) | product/geospatial | every conversion gate |
| GPL/LGPL tool distribution policy | legal | CLI/image contents, EPT/IFC support |
| Conversion pillar packaging (open CLI vs paid service) | product | `@visoraq/convert*` |
| Canonical manifest ownership + schema versioning | engineering | Layer Manager contract |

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
| Wrong CRS/datum in conversion | dataset placed wrong; safety defect | block on missing CRS; control-point gates |
| GPL/LGPL tool distribution | license exposure | subprocess/container policy; permissive default image |
| Converter output drift between versions | silent dataset changes | pin image digest; manifest converter version; regression fixtures |
| Browser/backend capability mismatch | user expectations | explicit format matrix + per-environment limits |
| Job sandbox escape / resource exhaustion | host compromise/DoS | rootless containers, cgroups, no network, argv arrays, archive limits |

## 3. Explicit non-goals for this phase

- No production code changes, package rename, license change, or publish.
- No engine refactor or renderer rewrite.
- No change to the verified 70/71 functional status or the consumer matrix.
- No new documentation system; extend `docs/sdk-design/` only.

## 4. Recommended order of decisions

1. Brand/scope (cheap, unblocks naming).
2. Pro feature list + profile policy (drives code moves).
3. License server deployment model (drives activation design).
4. CLA and EULA text (legal, can run in parallel).
5. Then Phase 0 → 1 implementation.
