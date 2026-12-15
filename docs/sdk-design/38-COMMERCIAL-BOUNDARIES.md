# 38 — Commercial Boundaries

Status: analysis. Pricing, feature tiers and customer commitments are **not decided**.
Every tier assignment here is PROPOSED and untested until product approval. No numbers, no
customer names.

## 1. Method

Evidence is limited to what this repository contains: source, tests, the functional and
performance audits, and the design docs. Product claims are marked PROPOSED or UNVERIFIED.
No claim below relies on "the license is BSD-2, therefore it can be sold"; the provenance
analysis in `LICENSE-AUDIT.md` is treated as authoritative.

## 2. What is valuable and defensible

"Code value" is what a buyer could in principle copy from the repository. "Service value" is
what survives copying.

| Asset | Evidence | Type | Copyable? |
|---|---|---|---|
| LOD/streaming engine with measured CPU cost reductions | `docs/performance/README.md` (loop CPU −38 %, render CPU −33 %, React commits 0 during orbit drag); `src/core/rendering/Potree_update_visibility.ts` | code | yes, if the source is visible; the tuning effort is the barrier, not the algorithm |
| Format breadth: Potree 1.x/2.0, EPT, COPC, LAS/LAZ, GeoPackage, Shapefile, Arena4D | `src/core/index.ts:99-107`, `src/core/arena4d/PointCloudArena4D.ts` | code | yes, with time and fixture data |
| Verified tool suite | `docs/functional-audit/final-acceptance.md:11-20` — 70 PASS / 1 PARTIAL of 71; only `R13 Normals` partial | code + evidence | copying code does not copy the test evidence |
| React integration (viewer, sidebar, layers, measurement, property panels, inspector) | `src/react/index.ts` (15 top-level components plus `src/react/panels/`) | code | yes |
| Cesium camera sync | `src/cesium/index.ts`, `src/core/navigation/CesiumControls.ts` | code | yes |
| Map adapter | `src/viewer/map.ts:32` (`MapView`) | code | yes |
| Headless core usable without DOM | `src/core/index.ts:1-3` ("100% Headless"), core entry `vite.config.js:58` | architecture | yes |
| Manifest + validation contract | `28-DATASET-MANIFEST.md` (design), not implemented | design | yes, but the operational discipline is not in the doc |
| Conversion pipeline | design docs 21–30; no converter code in this repo | service | only if the toolchain, images and QC stay operational |
| Enterprise deployment, licence service, support | `LICENSE-SYSTEM.md`, `IMPLEMENTATION-ROADMAP.md` Phase 4; not implemented | service | no — it is an operating capability |
| Correctness evidence: control points, CRS policy, dataset fixtures | `docs/functional-audit/` (matrix, dataset coverage, mathematical validation) | evidence | no |

Distinction that drives the boundary: the engine is **code value**, and a determined buyer can
rewrite it. What does not transfer by copying: validated behaviour across 71 tool paths,
format correctness with real datasets, the conversion/QC pipeline, deployment and support.

## 3. Candidate boundaries (PROPOSED)

| Candidate | Contains | Who buys | Why not trivially copied | Enforceable boundary |
|---|---|---|---|---|
| **Open core engine primitives** | octree/LOD traversal, streaming, workers, renderers, camera/controls, core types | nobody directly; it is the adoption surface | it is public by design; value is credibility and integration | none needed; BSD-2 |
| **Ready-to-use SDK** | viewer facade, React bindings, tools, project persistence, format loaders that already exist | application teams embedding a viewer | integration cost, consumer matrix across Vite/Webpack/Next (`PACKAGE-STRATEGY.md` §7), React state handling | package boundary + licence token |
| **GIS integration** | Cesium camera sync, map adapter, GeoPackage/Shapefile ingestion, CRS handling | GIS teams and integrators | peer-matrix and coordinate correctness are hard to reproduce; adapters are not standalone | separate package/entry + capability id |
| **Advanced analytics** | profile export, volume/measurement export, batch analysis, client-side analytics | survey/analysis teams producing deliverables | output correctness and formatting, not the algorithm | capability id at API/tool activation; server-side for heavy jobs |
| **Data conversion & processing** | pipeline adapters, job runner, terrain/raster/vector conversion, manifest writer, CLI/service | survey/scanning providers with raw data | tool integration (PDAL/GDAL/PotreeConverter), QC, container operations, per-format loss knowledge | server-side execution; image access; licence |
| **Enterprise deployment** | self-hosted licence service, SSO/audit, floating seats, air-gapped activation, white-label, support | large organisations | operational capability, security review, SLA, deployment on customer infrastructure | contract + on-prem artifacts |

Notes:

- The conversion boundary is the strongest: the value runs where the buyer's data is
  processed, not in the browser bundle.
- The SDK boundary is the weakest technically (browser JS can be patched,
  `LICENSE-SYSTEM.md` §1, §11); it is enforced commercially through licensing, updates and
  audit, not technically.
- GIS integration is the most disputed product decision (`PACKAGE-STRATEGY.md` §9 item 3);
  no decision here.

## 4. Anti-patterns (rejected)

1. **Per-feature micro-gating of measurement/navigation.** The free tier must remain the
   verified baseline; charging for M01–M08 or N01–N07 would make the community product
   non-credible and contradicts the 70/71 evidence
   (`FEATURE-ENTITLEMENTS.md` §2-3).
2. **Hiding already-verified features to differentiate tiers.** No feature removal to make a
   tier look different (`ARCHITECTURE.md` §2 invariant 6).
3. **Entitlement checks in hot paths.** Never in `updateVisibility`,
   `Potree_update_visibility`, worker pools, shader/uniform updates or per-frame React state
   (`ARCHITECTURE.md` §2 invariant 1, §4; `FEATURE-ENTITLEMENTS.md` §2). The guard is an
   instrumented provider that records zero calls during a 60-frame camera run.
4. **Paid code shipped in the open bundle behind a flag.** If the code is present, it is not
   protected, and it bloats the package (`PACKAGE-STRATEGY.md` §8).
5. **Trial watermark inside WebGL.** A DOM watermark outside the render loop, if used at all
   (`FEATURE-ENTITLEMENTS.md` §4).

## 5. Enforcement points (PROPOSED)

| Layer | Where | Checked at |
|---|---|---|
| Viewer API | quality/renderer selection | `render.hq` |
| Viewer API | project save/load | `project.persistence` |
| Viewer API | Cesium attach / `/cesium` bootstrap | `camera.cesium` |
| Tools | `startTool` / toolbar handler | tool capability, if any |
| Exporters | export call | `analysis.*` |
| Loaders | `loadPointCloud` for a gated format | `io.*` |
| React | `useEntitlement` for disabled state | display only |

Capability list, copied from `FEATURE-ENTITLEMENTS.md` §1. Tier column is PROPOSED:

| Capability id | PROPOSED tier | Notes |
|---|---|---|
| `render.hq` | Professional | two-pass splat pipeline; already exists |
| `analysis.profile.export` | Professional | profile creation/viewing stays free (open question) |
| `project.persistence` | Professional | multi-session workflow |
| `io.geopackage` | Professional | optional heavy peers |
| `imagery.360` | Professional | specialized visualisation |
| `camera.cesium` | Professional | GIS differentiator; product decision pending |
| `camera.animation` | Professional | presentation workflow |
| `presentation.pov` | Professional | presentation workflow |

All capability ids and their tier assignment are PROPOSED/UNVERIFIED. Nothing is implemented;
the entitlement seam itself is Phase 1 (`IMPLEMENTATION-ROADMAP.md`).

## 6. Open-source boundary question (analysis, no decision)

What could stay open without destroying the commercial case:

- engine, loaders, renderers, tools, React bindings, Cesium adapter, map adapter — i.e. most
  of today's package;
- the manifest schema and validator (they are contracts, and open contracts increase adoption);
- basic viewing, measurement, clipping, scene management (the verified baseline).

The moat is not the source:

| Moat | Why it survives openness |
|---|---|
| Correctness evidence | 71-row matrix, control-point datasets, per-format loss documentation; expensive to reproduce, not to read |
| Conversion/pipeline operations | tool integration, container hygiene, job reliability, QC; runs server-side |
| Format and CRS competence | mistakes here are expensive; buyers pay for known-good behaviour |
| Enterprise deployment | SSO/audit/floating seats/air-gap/support are operations, not files |
| Integration surface | consumer matrix, versioned releases, provenance, documentation |

Consequence: publishing more of the SDK is defensible **if** the pipeline/enterprise value is
real. Publishing less is not automatically safer; a small open surface weakens adoption
without protecting the code that can be copied anyway. The actual decision gate is the pro
feature list (`IMPLEMENTATION-ROADMAP.md` §0), not repository visibility.

## 7. Provenance and IP notes relevant to commercialization

- **BSD-2 obligations.** Ship the Potree copyright notice and licence text with every
  distribution; retain `LICENSE` unchanged (`LICENSE-AUDIT.md` §2). Public source
  redistribution keeps notices in the source; npm/binary distribution reproduces them in the
  package and docs.
- **Trademark.** BSD-2 grants no trademark rights. Do not market the product as "Potree";
  attribute "Based on Potree by Markus Schütz". Avoid implying endorsement by TU Wien, Potree,
  Cesium or WebODM (`REPOSITORY-STRATEGY.md` §4).
- **Assets.** Third-party icons/textures have their own terms; `brick_pavement.jpg` may not be
  redistributed as stock and is a release blocker (`LICENSE-AUDIT.md` §4-5). Skybox provenance
  is undocumented.
- **Inlined decoders.** laz-perf (Apache-2.0), brotli (MIT header points at a missing file),
  zstd (BSD-3), Shapefile family (BSD-3) lack notices in the tarball
  (`LICENSE-AUDIT.md` §5). Notices are required for every commercial release.
- **GPL/LGPL tool isolation.** Conversion tools include LGPL (GEOS, Entwine, IfcOpenShell) and
  GPL (Untwine, CloudCompare) components (`30-CONVERTER-LICENSE-AUDIT.md:12-27`). A subprocess
  or container is **not automatic compliance**: distribution obligations are per mode
  (linked vs shipped image vs subprocess-only), the licence of the image contents applies, and
  an LGPL library linked into a shipped binary needs the corresponding source/relink rights.
  Audit each delivery mode separately; never bundle a GPL tool into the SDK.
- **WebODM.** AGPL-3.0; used only as a behavioural reference, no code copied
  (`LICENSE-AUDIT.md` §5A). Running any AGPL service in a SaaS is a separate legal decision.
- **Contributions.** No CLA in-tree today; adopt one before accepting contributions that may
  later move to a proprietary package (`REPOSITORY-STRATEGY.md` §5).
- **Patents.** BSD-2 has no explicit patent grant; features with patent exposure need legal
  review (`LICENSE-AUDIT.md` §2, §6).

## 8. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Licence bypass in the browser | lost revenue from dishonest users | accept as a known limit (`LICENSE-SYSTEM.md` §11); put high-value logic server-side; domain binding, leases, revocation, audit |
| Code copying | someone rebuilds the SDK | moat is evidence/pipeline/support, not source; permissive upstream already allows closed derivatives; compete on releases and correctness |
| Support burden from a broad free tier | margin erosion | define supported platforms and versions; documentation, consumer matrix, issue templates |
| Brand confusion with Potree | legal/brand risk, lost attribution | rename product, keep attribution line, never imply endorsement; do not present as official Potree |
| Over-gating | community abandonment | keep the verified baseline free; no micro-gating |
| Under-gating | no commercial differentiation | pick boundaries that can be enforced (server-side, deployment) rather than browser flags |
| Licence token leak/sharing | revenue | short leases, domain binding, revocation, floating seats (`LICENSE-SYSTEM.md` §5, §7) |
| Conversion licence exposure | legal | per-mode audit; permissive default image; separate GPL image with source offer (`PACKAGE-STRATEGY.md` §10) |

## 9. Open questions (owner: product/legal)

1. Which capabilities move to a paid package; specifically Cesium, GIS importers, profile
   export and POV (`PACKAGE-STRATEGY.md` §9).
2. Open-source publication scope of `visoraq-sdk`; the private repo does not change upstream
   licensing.
3. Whether the manifest/schema is open (recommended) and whether the validator is.
4. Whether enterprise value is deployment/support only until the pipeline exists.
5. Pricing, seats and trial policy — not decided, not estimated here.
