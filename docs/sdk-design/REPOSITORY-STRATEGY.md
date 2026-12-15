# Repository Strategy

## 1. Current state

- `origin` = `https://github.com/hungtx2001/potree.git`; product branch
  `refactor/npm-package`; upstream lineage preserved (1676 commits, merge from
  `upstream/develop`).
- 64 authors; upstream copyright notices intact; `LICENSE` identical to `potree/potree`.
- The fork has diverged substantially: ESM-only build, TypeScript, new loaders, React suite,
  reworked tools, performance work, consumer test matrix.
- Branch landscape includes `feature/webodm-sync`, used as a behavioral reference during the
  functional work.

## 2. Options

| Option | Pros | Cons |
|---|---|---|
| A. Keep developing the fork as-is (public) | zero migration cost; history and attribution obvious | product brand tied to upstream; public core and private pro mixed in one repo (leaks pro code or needs private branches) |
| B. New product repo with preserved history; public core + private commercial repo | clear brand/IP boundary; pro code never touches the public repo; CI and release per repo | migration work; two-repo coordination |
| C. Monorepo, public core + private packages via npm registry access | single CI, atomic versioning | public repo cannot hold private code unless a separate private remote is used; contributors see only public packages |
| D. Fully private product repo | simplest IP control | loses open-core adoption and community diagnostics |

## 3. Recommendation

**Option B**, with an explicit upstream remote:

1. **Public core repository** (`brand/potree` or similar): the current engine/viewer/react/
   cesium code, BSD-2, preserved git history, upstream attribution and `NOTICE`.
2. **Private commercial repository** (`brand/potree-pro`): `@brand/pro` and
   `@brand/enterprise`, EULA, license server client, enterprise deployment assets. Depends on
   the published core package, never the reverse.
3. Keep `upstream` remote pointing at `potree/potree` (or the specific fork lineage) for
   audit/diff, not for automatic merges.

Why not keep the current fork as the product repo: the public repo would have to either
publish pro code (impossible) or hide branches in the same repo (fragile access control,
accidental leaks, confusing history). A second private repo is cheaper than a leak.

### Preserve history and attribution

- Do not squash or rewrite upstream history. BSD-2 requires retaining copyright notices, and
  history is the cheapest provenance proof.
- Add `NOTICE` and `AUTHORS`; keep `LICENSE` unchanged.
- If the repository is moved, use GitHub's transfer/mirror (preserves commits and contributors)
  or a clone + push, not `git filter-repo` that rewrites authorship.

### Upstream synchronization

The fork is no longer a drop-in upstream consumer (ESM rewrite, new architecture). Policy:

| Change type | Policy |
|---|---|
| Security fix in upstream | manual port + test within 1 sprint |
| Bug fix relevant to shared code | evaluate and cherry-pick with a regression test |
| Feature from upstream | product decision, not automatic |
| Quarterly | diff upstream `develop` against our provenance baseline; record decisions in `docs/upstream-sync.md` |

Track the upstream commit used for each merge (`git log --grep=upstream`) and keep the last
synced SHA in the sync document.

## 4. Branding and naming

- BSD-2 grants no trademark rights. Do not ship a product called "Potree", and do not present
  it as the official Potree release.
- Recommended: independent product brand; README first line "Based on Potree by Markus
  Schütz (BSD-2-Clause)"; keep the upstream copyright block in `LICENSE`.
- npm scope: the current `@hungtx2001/potree` is a personal scope. Move to an organization
  scope for commercial launch; publish a deprecation notice on the alpha package, do not
  delete history.
- Avoid implying endorsement by TU Wien, Potree, Cesium, or WebODM.

## 5. Licensing of our work

- Public core: BSD-2-Clause (same as upstream) — simplest inbound/outbound story, keeps
  compatibility with the existing fork.
- Commercial packages: proprietary EULA; per-seat/domain terms; redistribution restrictions.
- Contributions: adopt a **CLA** granting the project the right to relicense contributions.
  Without it, every external contribution is BSD-2-only and cannot be moved to the
  proprietary package later. Alternative DCO is lighter but does not grant relicensing;
  given the commercial plan, CLA is the right trade-off. Document it in `CONTRIBUTING.md` and
  require it in CI.

## 6. Release management

- Branching: `main` (releasable), `next` (alpha), short-lived feature branches. Current
  `refactor/npm-package` becomes `main` at launch.
- Tags: `v2.0.0-alpha.N`, `-beta.N`, `v2.0.0`; no tag before GPU acceptance on Windows.
- npm dist-tags: `alpha`, `beta`, `latest`; publish with provenance.
- Two-repo release: tag core, publish core, then bump `pro` peer dependency in a coordinated
  release; `pro` CI runs the core consumer matrix against the published tarball.
- Changelog: keep human changelog for user-visible changes; do not log internals.
- Artifacts: publish CycloneDX SBOM and `THIRD-PARTY-NOTICES` with every release.

## 7. CI and compliance gates

| Gate | Tool |
|---|---|
| Typecheck / build / unit / browser E2E | existing scripts |
| Consumer tarball matrix | existing `tests/consumer` |
| License allowlist | new script over the production dependency graph |
| SBOM | CycloneDX generator |
| Notices | generated from lockfile + vendored components |
| Package validation | `publint`, `attw`, `npm pack` content assertions |
| Secret scan | CI secret scanning; never commit signing keys |
| Pro leak check | private repo CI verifies no `@brand/pro` import in core and vice versa |

## 8. Migration checklist (when approved)

1. Choose brand, org scope, repository names.
2. Create the public repo as a mirror; keep history, `LICENSE`, add `NOTICE`/`AUTHORS`.
3. Create the private repo; move nothing yet — first bring up CI and a placeholder package.
4. Add license/notice/SBOM gates to both.
5. Update README, package metadata, docs links; keep "based on Potree" attribution.
6. Deprecate the alpha npm name with a pointer to the new package.
7. Do not publish, tag, or transfer until brand and legal review are approved.
