# Upstream provenance baseline

Recorded before creating the product repository mirror (`37-REPOSITORY-MIGRATION.md` step 1).
Every value below was read from this checkout, not from documentation.

## Baseline

| Fact | Value | Command |
|---|---|---|
| Baseline HEAD | `e3e1c8d15825ab106cd98ab5843147f6065b0e6e` (`docs(sdk): fix cross-document section references`) | `git rev-parse HEAD` |
| Product remote | `https://github.com/hungtx2001/potree.git` | `git remote -v` |
| Branches | `main`, `refactor/npm-package` | `git for-each-ref refs/heads` |
| Tags | none | `git for-each-ref refs/tags` |
| Commits | 1683 | `git rev-list --count HEAD` |
| Author identities | 64 name/email pairs, 56 distinct emails | `git shortlog -sne HEAD` |
| `LICENSE` sha256 | `e90db66e74cd5888d5bd8e254929f74835997f336d25372fcb824a7be53baf20` (1571 bytes) | `sha256sum LICENSE` |

## Upstream identity

- Project: Potree by Markus Schütz, TU Wien — `https://github.com/potree/potree`.
- License: BSD-2-Clause, `Copyright (c) 2011-2020, Markus Schütz. All rights reserved.`
- Last merged upstream history: `eb1c4f4ce4ab932a8eed8f03047f039478878cc1`
  (`Merge remote-tracking branch 'upstream/develop' into ept-merge`, 2018-11-20).
- `LICENSE` verified byte-identical to upstream `master` at the time of recording:
  `curl -fsSL https://raw.githubusercontent.com/potree/potree/master/LICENSE` produced sha256
  `e90db66e74cd5888d5bd8e254929f74835997f336d25372fcb824a7be53baf20`, equal to the local file.

## History rules

- No squashing, no `git filter-repo`, no authorship rewrite (`37-REPOSITORY-MIGRATION.md` §3).
- `LICENSE` is never edited; upstream copyright notices stay in place.
- `upstream` is a read-only remote in the product repository. It is **not** configured here yet:
  this checkout has a single remote (`origin` → the fork), so upstream merge SHAs in history are
  the only recorded upstream reference.
- `master` from upstream is not fetched into this checkout; do not claim upstream parity beyond the
  SHA above.

## Product repository (created 2026-12-15)

| Fact | Value |
|---|---|
| Repository | `https://github.com/hungtx2001/visoraq-sdk` |
| Visibility | `PRIVATE` (verified with `gh repo view --json isPrivate,visibility` after creation) |
| Default branch | `main` |
| Branches mirrored | `main` (from fork `refactor/npm-package`), `refactor/npm-package` |
| Remote HEAD at verification | `dace32a97077a6a92f156c26410749cbcda47a7d` = local HEAD |
| History | 1684 commits, root commit `c9b16cc4` present, 64 author identities — identical to the source |
| `LICENSE` on mirror | blob `a1e6a6e3` = local `HEAD:LICENSE` (byte-identical) |

`main` on the product repository is a fast-forward of the fork's `main` (`5636cd47` is an
ancestor, 114 commits behind at migration time). No commit was rewritten, no ref was forced.
The fork keeps its original history and stays the upstream-synced copy.

Local remote layout after migration: `origin` → fork, `upstream` → `potree/potree` with pushes
disabled (`no-push-disabled`). The product repository is not configured as a local remote; pushes
are explicit URLs until the fork is retired.

## Known compliance gaps at baseline

These are open items, not claims of compliance (`LICENSE-AUDIT.md` §3):

1. `laz-perf` (Apache-2.0) is inlined into two worker bundles, but no license text is vendored and
   the npm tarball ships none. Apache-2.0 §4 requires shipping the license.
2. `zstd-codec` and its BSD-3-Clause zstd core are inlined; no license file vendored.
3. The Brotli decoder source references a `LICENSE` file that is absent from the repository.
4. `THIRD-PARTY-NOTICES.md` does not exist yet; `NOTICE` lists attribution without full license
   texts.
