# Contributing

This repository is a fork of [Potree](https://github.com/potree/potree) (BSD-2-Clause,
Copyright (c) 2011-2020, Markus Schütz). Upstream copyright notices must be preserved in every
contribution.

## Before you contribute

- Read `LICENSE` and `docs/sdk-design/LICENSE-AUDIT.md`.
- Do not add code that cannot be distributed under BSD-2-Clause unless it stays an optional peer
  dependency (see the component inventory in the license audit).
- Do not copy code from GPL, AGPL or LGPL projects into this repository.
- Do not add datasets, assets or fonts without a recorded license and attribution.

## Inbound license

Contributions are currently accepted under the repository's BSD-2-Clause license
(inbound = outbound). A contributor license agreement is **not** in force yet: it is a pending
legal decision, required before any contribution could move to a proprietary package
(`docs/sdk-design/REPOSITORY-STRATEGY.md` §5). Until it exists, do not assume contributions are
relicensable beyond BSD-2-Clause.

## Pull requests

- Keep changes scoped; this project is an engine, not a demo application.
- Run the gates the repository defines: typecheck, build, unit tests, and the browser tests that
  cover the code you touched.
- Include a regression test for every bug fix.
- Do not reformat unrelated code.

## Reporting

Security issues: report privately to the maintainer listed in `package.json`, not in a public
issue.
