# Repository Strategy

Status: decisions approved 2026-12-15; migration **not executed**. This document is the
canonical summary. The detailed target topology, cross-repository contracts and ordered
migration checklist live in `37-REPOSITORY-MIGRATION.md`; do not duplicate them here.

## 1. Current state

- `origin` = `https://github.com/hungtx2001/potree.git`; product branch
  `refactor/npm-package`; HEAD `c066786d`; upstream lineage preserved (1676 commits).
- 64 authors; upstream copyright notices intact; `LICENSE` identical to `potree/potree`
  (BSD-2-Clause).
- One ESM package, five subpath exports, 3.9 MB tarball / 7.6 MB unpacked / 352 files
  (`package.json:2-61`, `vite.config.js:56-63`).
- The fork has diverged substantially: ESM-only build, TypeScript, new loaders, React suite,
  reworked tools, performance work, consumer test matrix.
- `feature/webodm-sync` remains a behavioural reference only.

## 2. Approved topology (hybrid monorepo)

Three **private** repositories, each a monorepo of one package family. Not one repository per
module.

| Repository | Owns | Status |
|---|---|---|
| `visoraq-sdk` | engine, geospatial core, camera sync, map adapters, layer manager, viewer, tools, React, client-side analytics | to be created |
| `visoraq-pipeline` | converter registry, CLI, backend processing, terrain/raster/vector conversion, heavy analytics, job orchestration | to be created |
| `visoraq-platform` | tenant/auth/billing/licence service, project hosting, deployment, support tooling | after commercialization |

Dependency direction: `platform` → published `sdk` and `pipeline`. `sdk` and `pipeline` have
**no import edge** between them; their only shared contract is the versioned
`@visoraq/schema` artifact (manifest schema + generated types + validator).

Why hybrid monorepo: atomic changes inside a family, a clear contributor surface, and a real
IP boundary without splitting the engine into peer-version-fragile packages. The detailed
comparison and the rejected alternatives are in `37-REPOSITORY-MIGRATION.md` §4.

## 3. Branding and naming

- **VisoraQ** is the brand for the whole ecosystem (approved). It is not yet a repository
  name, npm scope, or published package.
- BSD-2 grants no trademark rights. Do not ship a product called "Potree" and do not present
  it as the official Potree release. README first line:
  "Based on Potree by Markus Schütz (BSD-2-Clause)"; keep the upstream copyright block in
  `LICENSE`.
- The current `@hungtx2001/potree` is a personal scope. The move to a `@visoraq/*` scope
  happens only in migration step 8, after the scope gate; the alpha package is then
  deprecated, never unpublished.
- Avoid implying endorsement by TU Wien, Potree, Cesium, MapLibre, OpenLayers or WebODM.

## 4. Licensing

- Upstream and our fork: BSD-2-Clause. **The private repository does not change the license
  of upstream code.** Every distribution keeps `LICENSE`, `NOTICE`, `AUTHORS` and the
  attribution line.
- Public-core scope is **undecided**. Nothing is published in this phase; the topology works
  for either outcome because paid code lives outside `visoraq-sdk`'s open entry points.
- Commercial packages (`pro`, `platform`): proprietary EULA, per-seat/domain terms.
- Contributions: adopt a **CLA** before accepting external contributions that might later
  move to a proprietary package. DCO is lighter but grants no relicensing; with the
  commercial plan, CLA is the right trade-off.
- Conversion tools: permissive first; GPL/LGPL tools are studied and isolated per delivery
  mode, but a subprocess or container is **not** automatic compliance (`30-CONVERTER-LICENSE-AUDIT.md`).

## 5. Upstream synchronization

The fork is no longer a drop-in upstream consumer (ESM rewrite, new architecture). Policy:

| Change type | Policy |
|---|---|
| Security fix in upstream | manual port + regression test within one sprint |
| Bug fix relevant to shared code | evaluate and cherry-pick with a regression test |
| Feature from upstream | product decision, not automatic |
| Quarterly | diff upstream `develop` against the recorded provenance baseline; record decisions in `docs/upstream-sync.md` |

Track the upstream SHA used for each merge (`git log --grep=upstream`) and keep the last
synced SHA in the sync document.

## 6. Release management (after migration)

- Branching: `main` (releasable), `next` (alpha), short-lived feature branches. The current
  `refactor/npm-package` becomes `main` at launch.
- Tags: `v2.0.0-alpha.N`, `-beta.N`, `v2.0.0`; no tag before physical-GPU acceptance on
  Windows.
- npm dist-tags: `alpha`, `beta`, `latest`; publish with provenance.
- Coordinated release order: `@visoraq/schema` → `visoraq-sdk` → `pipeline`/`platform` bump.
  The SDK consumer matrix runs against the published tarball, not the workspace.
- Every release ships a CycloneDX SBOM and `THIRD-PARTY-NOTICES.md`.

## 7. CI and compliance gates

| Gate | Tool |
|---|---|
| Typecheck / build / unit / browser E2E | existing scripts |
| Consumer tarball matrix | existing `tests/consumer` |
| License allowlist | script over the production dependency graph |
| SBOM | CycloneDX generator |
| Notices | generated from lockfile + vendored components |
| Package validation | `publint`, `attw`, `npm pack` content assertions |
| Secret scan | CI secret scanning; never commit signing keys |
| Core-boundary check | no `platform`/pipeline import in SDK entries; no pro code in open entries |
| Provenance check | no `/tmp`, `/home/`, `C:\` paths in `dist/**`, `*.d.ts`, tarball |

## 8. Migration checklist

The ordered, per-step checklist with exit criteria and risk is
`37-REPOSITORY-MIGRATION.md` §3. Summary of the gates:

1. Freeze provenance baseline; mirror history (`git clone --mirror`, never rewrite).
2. Add `NOTICE`/`AUTHORS`/`CONTRIBUTING.md` (CLA); keep `LICENSE` byte-identical.
3. Create empty `visoraq-pipeline` and `visoraq-platform` with CI; no sdk import yet.
4. Recreate CI gates in all three repos and prove each fails on a seeded violation.
5. Publish `@visoraq/schema@1.0.0`; both consumers install the tarball, not a path.
6. Rename package identity **only after** the scope gate; deprecate the alpha package.
7. Extract approved commercial features to the private repo; community behaviour unchanged.
8. First coordinated release; consumer matrix against the published tarball.

Steps 1–5 are mechanically safe while decisions are pending. Steps 6–8 are gated by the
scope/pricing/open-source decisions.

## 9. Cross-repository contracts

Normative table (owner, versioning, compatibility, CI verification) is
`37-REPOSITORY-MIGRATION.md` §2. Summary:

| Contract | Owner | Rule |
|---|---|---|
| Manifest schema `schemaVersion` | shared `@visoraq/schema` | readers reject unknown MAJOR, ignore unknown MINOR |
| Capability ids | `visoraq-sdk` | append-only; unknown id → `false` in prod |
| Licence token schema | `visoraq-platform` | claims additive; verifier rejects unsupported `fv` |
| Conversion adapter protocol | `visoraq-pipeline` | semver; CLI and service share one protocol |
| Layer descriptor / manifest mapping | `visoraq-sdk` | follows manifest major |
| Resource URL layout | `visoraq-sdk` | public contract; base configurable |

## 10. Out of scope for this phase

No repository creation, transfer, rename, npm scope change, publish, tag or deprecation. No
code moved between repositories. No pricing or tier decision.
