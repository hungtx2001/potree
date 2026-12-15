# 37 — Repository Migration

Status: design, with steps 1–3 executed on 2026-12-15. The fork stays
`github.com/hungtx2001/potree` on `refactor/npm-package` and keeps the source of truth for now;
the product repository `visoraq-sdk` exists as a private mirror at HEAD `dace32a970`. Steps 4–12
are not executed. See "Execution log" at the end of this document and
`docs/upstream-sync.md` for verified values. One ESM package
(`package.json:2-3`, five subpath exports at `package.json:21-46`, published file set at
`package.json:47-61`).

## 1. Target topology

Three private repositories; each is a monorepo of its own package family ("hybrid": monorepo
per family, **not** one repository per module).

```
visoraq-platform           (after commercialization)
   │ depends on published versions only
   ├──────────────► visoraq-sdk          private, source-of-truth for the engine
   └──────────────► visoraq-pipeline     private, converters/CLI/service
                          │
                          └── shares only the schema artifact with sdk
```

| Repository | Packages | Owns |
|---|---|---|
| `visoraq-sdk` | engine/geospatial core, camera sync, map adapters, layer manager, viewer, tools, React bindings, client-side analytics | point cloud engine and browser SDK |
| `visoraq-pipeline` | converter registry, CLI, backend processing, terrain/raster/vector conversion, heavy analytics, job orchestration | raw → validated optimized dataset |
| `visoraq-platform` | tenant/auth/billing/licence service, project hosting, deployment, support tooling | commercial platform |

Dependency direction:

- `visoraq-platform` → `visoraq-sdk` and `visoraq-pipeline` (published versions, no source
  references, no git submodules).
- `visoraq-sdk` and `visoraq-pipeline` do **not** depend on each other as packages. Their
  only shared contract is the manifest schema and the capability ids.
- Cycles are impossible by construction: sdk and pipeline have no import edge between them.

Where shared schemas live: **one tiny versioned artifact, `@visoraq/schema`**, published from
its own directory inside `visoraq-sdk` (or a fourth repository if the release cadence
diverges). It contains JSON Schema + generated TypeScript types + a validator, nothing else:
no three.js, no Node-only code, no product logic. Justification:

| Option | Problem |
|---|---|
| Copy types into both repos | guaranteed drift; the manifest is the only handoff, a silent schema mismatch is the highest-cost defect in the pipeline |
| Generate sdk types from a schema file in the pipeline repo | sdk would need the pipeline repo at build time, creating the dependency this topology removes |
| Git submodule / subtree | version pinning becomes a git operation, breaks independent CI and release |
| Shared package | one version to bump, explicit compatibility rule, testable; cost is one extra publish per schema change |

The schema package is the cheapest object that both sides can version independently of the SDK
tarball. It must stay permissively licensed (no commercial logic, no licence enforcement).

## 2. Cross-repository contracts

| Contract | Owner | Versioning rule | Compatibility policy | CI verification |
|---|---|---|---|---|
| `@visoraq/sdk` package | sdk | semver; major for public API break (`ARCHITECTURE.md` §2 invariant 5) | consumers on `^2`; declarations checked by `attw` | `typecheck`, `test`, `build`, `package:validate` (`.github/workflows/ci.yml:27-31`) |
| `@visoraq/pipeline` packages | pipeline | semver; major for job/adapter protocol break | platform pins a tested minor range; CLI and service share the protocol | pipeline CI: adapter integration + container smoke against the published schema |
| Manifest schema (`schemaVersion`) | shared schema | MAJOR.MINOR; readers reject unknown MAJOR, ignore unknown MINOR (`28-DATASET-MANIFEST.md` §1, §6) | sdk `2.x` reads manifest major `1` for at least one SDK major cycle | schema package unit tests + fixture manifests per major |
| Capability ids | sdk (registry), consumed by platform | ids are append-only; rename/delete is breaking (`FEATURE-ENTITLEMENTS.md` §1) | unknown id → `false` prod, throw dev | manifest/registry test enumerates ids and tiers (`FEATURE-ENTITLEMENTS.md` §6) |
| Licence token schema | platform (issuer) | `v1` prefix in the token (`LICENSE-SYSTEM.md` §2); claims additive | verifier ignores unknown claims, rejects unsupported `fv` | verifier negative-case suite (`IMPLEMENTATION-ROADMAP.md` §2) |
| Adapter interface (conversion job) | pipeline | semver on the adapter protocol package | pipeline CLI and service run the same protocol; job records adapter version | pipeline integration test with a fake adapter (`IMPLEMENTATION-ROADMAP.md` D0) |
| Layer descriptor / manifest mapping | sdk (`34-LAYER-MANAGER.md`) | follows manifest major | mapping table is normative; unknown manifest major → error | layer-manager test matrix |
| Resource URL layout (`resolveResourceUrl`) | sdk | layout is a public contract; base is configurable | old bases keep resolving; no host-specific paths | `assets.spec.ts` per `docs/functional-audit/defect-registry.md:81` |
| Release provenance / SBOM | each repo | per release | every published artifact has SBOM + notices (`IMPLEMENTATION-ROADMAP.md` Phase 0) | `npm publish --provenance` (`.github/workflows/release.yml:47`), package content assertions |

## 3. Migration checklist

Ordered. Every step is reversible until the publish step; no step rewrites history.

| # | Step | Exit criteria | Risk |
|---|---|---|---|
| 1 | Freeze a provenance baseline: record HEAD, `git remote -v`, author count, upstream merge commits, `LICENSE` hash | `docs/upstream-sync.md` records the baseline commit and upstream SHA; `git log --grep=upstream` documented | low |
| 2 | Create `visoraq-sdk` as a mirror (`git clone --mirror` + push), not a fresh init | commit count and `git shortlog -sne` identical to the source repo; `LICENSE` byte-identical | low; mirror copies refs only if pushed with `--mirror` |
| 3 | Add `NOTICE`, `AUTHORS`, `CONTRIBUTING.md` (CLA), keep `LICENSE` untouched | files present, `LICENSE` diff empty, README first line "Based on Potree by Markus Schütz (BSD-2-Clause)" | legal: CLA gates external contributions; without it contributions cannot move to a proprietary package (`REPOSITORY-STRATEGY.md` §5) |
| 4 | Create `visoraq-pipeline` and `visoraq-platform` empty with CI and placeholder packages | CI green on an empty package; no sdk import yet | low |
| 5 | Recreate CI in all three: typecheck/lint/test/build, consumer matrix (sdk), licence allowlist, SBOM, notices, secret scan | each gate fails on a seeded violation (test commit, then revert) | medium: gates that are not exercised rot |
| 6 | Add the core-boundary check: no `@visoraq/platform`/pipeline import in sdk entries; no sdk source import from platform | CI job greps dependency graph and fails | medium: false positives on doc examples |
| 7 | Publish `@visoraq/schema` at `1.0.0` from the sdk repo | both other repos install the published tarball, not a path | low |
| 8 | Rename the package identity (`@hungtx2001/potree` → brand scope) **only after the brand/scope gate is approved** | new tarball builds from the same source; `exports` unchanged; consumer matrix green | high: brand and npm scope are undecided; any rename before approval is wasted work and breaks consumers |
| 9 | Deprecate the alpha package with a pointer to the new name; never unpublish | `npm deprecate` message live; old versions still installable | low |
| 10 | Bring up `visoraq-platform` against published `@visoraq/sdk` and `@visoraq/pipeline` versions only | lockfile contains no `file:`/`link:` entries | medium: local overrides leak into a release |
| 11 | Move commercial features into the private repo per the approved pro list (`FEATURE-ENTITLEMENTS.md` §3) | open package contains no pro implementation; community behaviour unchanged | high: must not gate already-verified features |
| 12 | First coordinated release: `@visoraq/schema`, sdk, then platform/pipeline bump | sdk consumer matrix runs against the published tarball; SBOM + notices present | medium: version skew across repos |

Steps 8–12 are gated by the decisions in `ARCHITECTURE.md` §11 and `IMPLEMENTATION-ROADMAP.md`
§0. Steps 1–7 are mechanically safe and can run while decisions are pending.

### History preservation

- No `git filter-repo`, no squash, no rewritten authorship. `LICENSE` and upstream copyright
  remain (`LICENSE-AUDIT.md` §1-2).
- Keep a read-only `upstream` remote. The product remote is the fork mirror, not
  `potree/potree`.
- For branch mapping: `refactor/npm-package` → `main` (releasable), `next` for alpha,
  short-lived feature branches only. `feature/webodm-sync` stays archived, read-only, as a
  behavioural reference (`LICENSE-AUDIT.md` §5A).
- Do not copy the 64-author history (`LICENSE-AUDIT.md` §1) into the other two repos; they
  start empty. Their provenance is their own.

### Execution log

| # | State | Evidence |
|---|---|---|
| 1 | done | `docs/upstream-sync.md`: HEAD `dace32a970`, 1684 commits, 64 author identities, `LICENSE` sha256 `e90db66e…` equal to upstream `master` |
| 2 | done for `visoraq-sdk` | private repo created with `gh repo create --private`; branches `main` and `refactor/npm-package` pushed at `dace32a970`; no force, no rewrite; `main` is a fast-forward of fork `main` (`5636cd47`) |
| 3 | done, CLA pending | `NOTICE`, `AUTHORS`, `CONTRIBUTING.md` added; `LICENSE` untouched (blob `a1e6a6e3` unchanged); README line 2 carries the attribution; `NOTICE`/`AUTHORS` added to `files` |
| 4–12 | not executed | blocked by the open decisions in `ARCHITECTURE.md` §11 (open-source scope, tiers, licence server) |

Step 3 caveat: `CONTRIBUTING.md` records that no CLA is in force, so contributions remain
BSD-2-Clause-only until legal review. That is the honest state; a CLA text must not be invented
in a migration step.

`visoraq-pipeline` and `visoraq-platform` were deliberately not created: they have no content and
step 4 requires placeholder packages and CI, which is design work, not migration.

## 4. Why hybrid monorepo

| Criterion | Hybrid monorepo (3 repos × package families) | Repo per module | Keep the fork |
|---|---|---|---|
| Atomic change cost | one PR for engine + layer manager + React; cross-family change needs two PRs but only through a published schema | 5–10 PRs for a single feature | one PR, but mixes open and paid code |
| CI cost | 3 pipelines; sdk already runs typecheck/lint/test/build/package validation (`.github/workflows/ci.yml`) | matrix of per-package pipelines plus a compat matrix | 1 pipeline, but every job must exclude private paths |
| Access control | repo-level; contributors see SDK only | fine-grained but many ACLs to maintain | impossible to hide pro code without private branches, which leak by accident |
| Contributor surface | clear: `visoraq-sdk` is the code people can read | confusing: which of 8 repos is "the product"? | public history contains commercial decisions |
| Peer/version drift | low: sdk is one install | high: `three`/`react`/`cesium` peer ranges across packages | n/a |
| Release complexity | 3 versions, one compatibility table | N versions per release train | 1 version, but two distribution channels from one source tree |
| Evidence | current single package ships 352 files / 3.9 MB tarball (`ARCHITECTURE.md` §1) and already passes a 4-framework consumer matrix (`PACKAGE-STRATEGY.md` §7); splitting the engine would multiply install surface with no customer benefit (`ARCHITECTURE.md` §7) | rejected | rejected for IP boundary |

The engine's value is the integrated LOD/streaming/worker pipeline; splitting it into separate
published packages would raise install complexity and peer-version risk (`ARCHITECTURE.md` §7).

## 5. Access control and leak prevention

- Private repositories by default. Visibility of `visoraq-sdk` is an undecided business
  question; the topology does not depend on it. If it later becomes public, the pro packages
  must already live elsewhere.
- **Core boundary check** in CI: sdk may not import platform or pipeline packages; the open
  entry points must not reach pro code. The build already enumerates entries
  (`vite.config.js:56-63`), so the check can walk the built entry graph, not just grep sources.
- **No pro code in `src/index.ts`, `src/core/index.ts`, `src/react/index.ts`,
  `src/cesium/index.ts`.** A paid module is registered by an explicit `installPro()` call, not
  a side effect (`ARCHITECTURE.md` §4, `PACKAGE-STRATEGY.md` §4).
- **Artifact provenance:** the packed tarball must contain no developer absolute paths and no
  local caches. The audit already found a consumer fixture dependent on `/tmp/cesiumpkg`
  (`docs/functional-audit/defect-registry.md:83`); the fix (`scripts/cesium-runtime.mjs`,
  `tests/browser/camera-cesium.spec.ts`) must stay enforced. `files` excludes test fixtures
  and caches (`package.json:47-61`); add an assertion that no `/tmp`, `/home/`, `C:\` path
  appears in `dist/**/*.js`, `*.d.ts` or the tarball.
- Release gates: licence allowlist, CycloneDX SBOM, `THIRD-PARTY-NOTICES.md` in `files`,
  secret scan, and the existing `package:validate` (`publint`, `attw`).
- Pro CI verifies no core file imports it and no pro file imports sdk internals; only the
  published type entry points.

## 6. Upstream sync after migration

| Change type | Policy | SLA |
|---|---|---|
| Security fix in upstream Potree | manual port, regression test | one sprint |
| Bug fix in shared code | evaluate, cherry-pick with a test | per release |
| New upstream feature | product decision, never automatic | n/a |
| Quarterly | diff upstream `develop` against the recorded baseline; record accept/reject in `docs/upstream-sync.md` | quarterly |

The fork is no longer a drop-in consumer (ESM rewrite, new architecture), so automatic merges
are out. Keep the last synced SHA in the sync document and reference it in release notes when
relevant.

## 7. Out of scope

- Performing the migration: no repo creation, no transfer, no rename, no publish, no npm
  deprecation in this phase.
- Deciding repository visibility, brand, npm scope, or pricing.
- Splitting the engine into per-module packages.
- Moving existing code between repositories before the Phase 3 pro extraction is approved.
