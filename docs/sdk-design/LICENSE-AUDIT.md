# License & IP Audit

Baseline: `a0566ff1` on `refactor/npm-package`.
Method: read `LICENSE`, git history, `package.json`, installed dependency license metadata,
`resources/LICENSE`, vendored source headers, and the packed tarball contents. No production
code was modified.

## 1. Chain of custody

| Fact | Evidence |
|---|---|
| Product repository | `https://github.com/hungtx2001/potree` (`git remote -v`) |
| Upstream project | `potree/potree` — Potree by Markus Schütz, TU Wien |
| History | 1676 commits retained, including `eb1c4f4c Merge remote-tracking branch 'upstream/develop'` |
| Local `LICENSE` | byte-identical to `potree/potree` master (`diff` empty) |
| License | BSD-2-Clause (`package.json`, `LICENSE`) |
| Copyright line | `Copyright (c) 2011-2020, Markus Schütz. All rights reserved.` |
| Contributors | 64 authors (`git shortlog`), dominated by M. Schütz; 106 local commits by Hungtx |
| History rewrite | none observed; upstream commits and copyright notices intact |

`LICENSE` was last changed upstream in `a18d2460` (2020), which bumped the copyright year and
removed the appended PLASIO/LASLAZ MIT section. The current file is the upstream BSD-2 text.

## 2. What BSD-2-Clause permits

BSD-2-Clause is a permissive license. It does **not** impose copyleft and does **not** require
source disclosure of derivative works.

| Question | Answer |
|---|---|
| Commercial use | Allowed |
| Closed-source derivative | Allowed, provided the copyright notice and disclaimer are retained |
| Binary / npm redistribution | Allowed |
| Relicensing our additions | Allowed for our own contributions; upstream portions remain BSD-2 |
| Patent grant | **None explicit** in BSD-2 — residual patent risk; legal review advised |
| Trademark | Not granted; the "Potree" name/logo is not licensed for product branding |
| Attribution | Required: source redistribution keeps the notice; binary redistribution reproduces it in docs/materials |

Two obligations therefore apply to every release:
1. ship the Potree copyright notice + BSD-2 text (already done: `LICENSE` in tarball);
2. do not use the upstream authors' names to endorse the product, and do not present the
   fork as the official Potree release.

## 3. Component inventory

Shipped = present in the npm tarball or inlined into a built worker bundle.

| Component | Version | License | Shipped | Obligation / note |
|---|---|---|---|---|
| Potree engine (fork base) | upstream + local | BSD-2-Clause | yes | retain notice + text |
| `three` | 0.186.1 | MIT | no (peer) | not redistributed; document peer requirement |
| `react`, `react-dom` | 19.3.1 | MIT | no (peer) | optional peer |
| `cesium` | 1.127 tested | Apache-2.0 | no (peer; test runtime cached outside package) | verify `tests/` and `.cache/` are excluded from `files` |
| `@tweenjs/tween.js` | 18.6.4 | MIT | bundled | retain notice |
| `copc` | 0.0.9 | MIT | bundled | retain notice |
| `i18next` | 26.5.6 | MIT | bundled | retain notice |
| `json5` | 2.2.3 | MIT | bundled | retain notice |
| `laz-perf` (WASM) | 0.0.7 | Apache-2.0 (npm metadata; upstream repo `hobuinc/laz-perf`) | **inlined** into `dist/assets/LASLAZWorker-*.js` and `EptLaszipDecoderWorker-*.js` (`data:application/wasm`) | Apache-2.0 §4: ship license copy; retain NOTICE if one exists. The npm tarball ships **no** license file. |
| `proj4` | 2.22.0 | MIT | bundled | retain notice |
| `shapefile` (+ `array-source`, `file-source`, `path-source`, `slice-source`, `stream-source`) | 0.6.6 | BSD-3-Clause | bundled | retain notice |
| `zstd-codec` | 0.1.5 | MIT wrapper; zstd core BSD-3-Clause | **inlined** into `EptZstandardDecoderWorker-*.js` (1.8 MB) | wrapper has no license file; zstd notice must be included |
| `@ngageoint/geopackage` | peer ≥4.2.10 | Apache-2.0 (upstream) | no | optional peer; document |
| `sql.js` | peer ≥1.8.0 | MIT | no | optional peer; document |
| Brotli decoder (`src/core/utils/brotli/decode.ts`) | Google Brotli | MIT (header retained) | bundled via `DecoderWorker_brotli` | header references a `LICENSE` file that is **not present** in this repo |
| Icons, textures, models (`resources/`) | mixed | see below | yes | `resources/LICENSE` is inside the tarball (523 B) |
| GLSL shaders (`src/core/materials/shaders/`) | Potree | BSD-2 | bundled | local refactor, provenance resolves to Potree commits |
| `resources/lang/*` translations | Potree contributors | BSD-2 (repo) | yes | no separate license found; contributor provenance to be confirmed |

Bundled prod dependency tree is small (21 packages, all MIT / BSD / Apache-2.0 / Unlicense),
with **no GPL/AGPL/LGPL** in the shipped graph.

## 4. Asset-level findings (highest legal risk)

`resources/LICENSE` records:

| Asset | Source | Terms | Risk |
|---|---|---|---|
| `icons/map_icon.png` | SITN PotreeViewer | listed as source only, no grant text | attribution recorded; confirm permission |
| navigation cube / camera icons | freepik | "free for commercial use without attribution" | acceptable; keep record |
| `images/vr_controller_help*` | Sketchfab model | CC-BY | attribution required and present in `resources/LICENSE`; surface it in README/release notes |
| `textures/brick_pavement.jpg` | wildtextures.com | free commercial use **but** may not be hosted for download, redistributed, or sold as stock | **shipping it inside an npm tarball is a redistribution** — replace with CC0/proprietary texture or obtain written permission |
| matcaps (`resources/textures/matcap/`) | Blender community | CC0 / public domain | acceptable; keep record |
| skybox textures | not documented | unknown | provenance gap — audit before release |

## 5. Compliance gaps found

1. **No `THIRD-PARTY-NOTICES`.** The tarball contains only the top-level Potree `LICENSE`
   plus `resources/LICENSE` and `resources/textures/LICENSE`. Apache-2.0 (laz-perf), MIT
   (brotli, copc, tween, i18next, json5, proj4, zstd-codec), BSD-3 (shapefile family) and
   zstd notices are not reproduced.
2. **`laz-perf` ships no license text** in its npm package, and its WASM is inlined into two
   worker chunks. Redistribution needs the Apache-2.0 text and a pinned provenance record
   (version + upstream commit used for the WASM build).
3. **Brotli MIT header points to a missing `LICENSE` file.** Add the Google MIT text to the
   notices bundle.
4. **`zstd-codec` embeds a zstd binary** under a BSD-3 license that is not surfaced.
5. **Texture redistribution restriction** for `brick_pavement.jpg` (see above).
6. **Trademark/branding.** The package name `@hungtx2001/potree` and README title use the
   upstream project name. BSD-2 grants no trademark rights. Rename the product and keep a
   "built on Potree" attribution before any commercial launch.
7. **Contribution ownership.** 64 authors, no `CLA`/`DCO` record in-tree. Contributions made
   directly to this BSD-2 repo are licensed under BSD-2 by default (inbound = outbound), which
   covers open distribution. A CLA is recommended **before** any dual-license/proprietary
   redistribution of those contributions.
8. **No SBOM / license policy gate** in CI. A dependency can be added without review.

## 5A. Reference implementations (provenance note)

The fork contains a branch `origin/feature/webodm-sync` used as a **behavioral reference** during
UI/measurement parity work (source comments cite its `Measure.js` and `SaveProject` behavior).
That branch's `LICENSE` is the Potree BSD-2 text, and a grep for AGPL headers found only the
substring `dragPlane` (false positive), not an AGPL notice.

However, `OpenDroneMap/WebODM` itself is **AGPL-3.0** (`LICENSE.md`, verified). Therefore:
- do not copy WebODM source into VisoraQ;
- reimplement behavior independently and keep the existing "reference" comments as citations of
  behavior, not code provenance;
- if WebODM is ever run as part of a SaaS, treat AGPL network-source obligations as a legal
  decision, separate from this SDK's BSD-2 code.

## 6. Commercialization verdict

| Capability | Verdict | Condition |
|---|---|---|
| Sell the viewer/SDK | Allowed | retain BSD-2 notice + disclaimer; replace restricted texture; add notices |
| Distribute closed-source `pro` package | Allowed for upstream code under BSD-2 | upstream notices must still ship in the product documentation |
| Publish npm tarball | Allowed | third-party notices + asset fix |
| Use "Potree" as product name | Not granted | rename; attribute as "based on Potree" |
| Patent-sensitive features | Unclear | BSD-2 has no patent grant; legal review |
| Trademark of our own brand | Requires registration | separate legal work |

No conclusion in this document rests on "the repo LICENSE says BSD, therefore everything is
commercializable". Assets, vendored decoders and peer/test runtimes were audited separately,
and the gaps above are release blockers.

## 7. Required actions before first commercial release

1. Generate `THIRD-PARTY-NOTICES.md` at build time from `package-lock.json` + vendored
   components, and add it to `files`.
2. Add upstream license texts for laz-perf (Apache-2.0), brotli (MIT), zstd (BSD-3),
   shapefile family (BSD-3).
3. Replace or license `brick_pavement.jpg`; document skybox provenance.
4. Rename product/package scope; keep "based on Potree by Markus Schütz" attribution.
5. Add CI license policy (allowlist MIT/BSD/Apache-2.0/ISC/CC0/Unlicense; block copyleft in
   shipped code) and CycloneDX SBOM generation.
6. Adopt a CLA (or DCO + explicit dual-license grant) before accepting new contributions.
7. Keep this audit under legal review; it is an engineering audit, not legal advice.
