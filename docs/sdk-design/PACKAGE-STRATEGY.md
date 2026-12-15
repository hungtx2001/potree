# Package & Distribution Strategy

Brand: **VisoraQ** (approved). Package/repository names below are the approved targets;
nothing is published or renamed in this phase (`37-REPOSITORY-MIGRATION.md`).

Baseline facts: one ESM package, five subpath exports, peers for `three`/`react`/`cesium`,
3.9 MB tarball, inlined worker WASM, resources shipped in-package, consumer matrix already
proven for Vite, React 19, Webpack 5, Next.js client-only, subpath and CDN asset bases.

## 1. Options compared

| Option | Tree shaking | Duplicate deps | Versioning | Asset handling | License enforcement | Verdict |
|---|---|---|---|---|---|---|
| Single public package, paid features behind flags | good | none | simple | already solved | `if (licensed)` in open code — trivially bypassed | rejected |
| Public core + proprietary plugin package(s) | good (pro is separate import) | none (peers) | lockstep 2.x | unchanged for core; pro ships its own | pro code is genuinely absent from open package | **recommended** |
| Fully private registry, one paid package | good | none | simple | unchanged | strong-ish (access control at install) | good for Enterprise; bad for adoption |
| Separate tarball per customer | good | none | manual | unchanged | access control + watermark | Enterprise on-prem only |
| Split engine into many packages | fine | peer drift risk | complex | duplicated asset roots | none | rejected |

## 2. Recommended distribution shape

Four artifacts, two of them public:

| Artifact | Visibility | Contents | License |
|---|---|---|---|
| `@visoraq/sdk` | private repo; publication scope undecided | viewer facade, `/core`, `/geospatial`, `/layers`, `/react`, `/cesium`, `/css`, resources, workers; adapter subpaths `/maplibre`, `/openlayers` when shipped | BSD-2 upstream obligations retained |
| `@visoraq/pro` | private registry / signed tarball | capability provider + feature packs moved from the open package | Commercial EULA |
| `@visoraq/platform` | customer registry / on-prem | license service client, SSO/audit hooks, floating seats, white-label, hosting | Enterprise EULA |
| `@visoraq/schema` | published from the SDK repo | manifest JSON Schema, generated types, validator — no product logic | permissive |
| `@visoraq/pipeline` + CLI/service | private / licensed download / Docker | conversion adapters, job runner, manifest writer | commercial; never imported by the SDK |

Rationale:

- Keeps the already-verified consumer integration matrix untouched: same package name,
  entries, peers and asset layout for the open tier.
- A separate `pro` package is the only way to make tree-shaking remove paid logic; a flag in
  the open bundle is both bypassable and dead weight.
- Private registry access is a business control, not a technical one; keep it for buyers who
  want managed updates, not as the sole protection.
- Do **not** split `core` further. The engine's value is the integrated LOD/streaming/worker
  pipeline; splitting it would multiply peer-version risk and install complexity for no
  customer benefit.

## 3. Dependency policy

- `three` stays a required peer with the current range `>=0.150.0 <0.190.0`. Never bundle it.
- `react`, `react-dom` stay optional peers; `@visoraq/sdk/react` entry fails clearly if missing.
- `cesium` stays an optional peer; the adapter must not import Cesium internals. The same rule
  will apply to MapLibre/OpenLayers: adapters live behind their own subpath entries, and
  `/core` must not import any of them.
- `@visoraq/schema` has no runtime peers and is the only shared artifact between the SDK and
  the pipeline.
- `@ngageoint/geopackage` / `sql.js` become **pro** peers if the GIS importers move to
  `pro`, so community installs stay lean.
- New runtime dependencies need license policy approval (see `LICENSE-AUDIT.md`) and a bundle
  budget check.

## 4. Tree shaking and bundle budget

- `@visoraq/sdk/core` must remain importable without React/Cesium/DOM code. The current
  root-entry side-effect removal work must be preserved; pro registration is an explicit call,
  not a side effect.
- Budgets to enforce in CI:
  - license verifier (in `pro`): ≤ 15 KB gzipped, no network in constructor;
  - `/core` entry must not grow by more than 5 % for entitlement plumbing;
  - no React re-render on camera frames (existing regression test must stay green).
- Pro packs are separate entry points; consumers opt in with a single explicit import:
  `import { installPro } from '@visoraq/pro'`.

## 5. Assets

- Core resources stay in `@visoraq/sdk/resources`, resolved through `resolveResourceUrl`.
- Pro assets, if any, ship under `@visoraq/pro/resources` and register their own base URL; do not
  mix asset roots.
- Custom CDN/subpath support must be tested for pro assets too (existing asset spec pattern).
- `files` must exclude test fixtures, `.cache/cesium`, consumer workspaces, and any dataset.

## 6. Versioning and release

| Concern | Rule |
|---|---|
| Core version | semver 2.x; breaking changes require major |
| Pro version | lockstep major/minor with core; `peerDependencies: { "@visoraq/sdk": "^2.x" }` |
| License feature version | token claim `fv`; SDK declares a supported minimum so new tokens don't unlock removed features |
| Dist-tags | `alpha`, `beta`, `latest`; no `latest` until GPU acceptance on Windows |
| Provenance | publish with `--provenance`; signed license tarballs for pro/enterprise |
| Docs | one docs site; tier labels on every feature page |

Do not publish or tag as part of this design phase.

## 7. Compatibility guarantees (consumer contract)

Already proven by `tests/consumer` and must remain true:

- Vite vanilla + React 19 mount from the tarball;
- Webpack 5 production build;
- Next.js client-only (no SSR import of DOM code);
- subpath deployment and custom `runtime.setResourcePath`;
- TypeScript declarations with `moduleResolution: bundler` and `node16`;
- no 404 for required resources; optional resources documented.

Adding `@visoraq/pro` must not change any of the above for consumers who never install it.

## 8. Rejected alternatives (why)

- **One package with runtime license flags**: paid code ships to everyone, so "closed" is a
  fiction; also bloats the open bundle.
- **Fully open with paid support only**: viable business, but leaves the requested
  Community/Professional/Enterprise product split unimplemented.
- **Per-feature micro-packages**: installation and peer-matrix explosion; users of the viewer
  would need 5–10 packages.
- **Bundling `three`/`react` to simplify installs**: duplicate React/three instances break
  consumers, violate the current peer contract, and inflate the tarball.

## 9. Decision gates

Decided 2026-12-15: brand VisoraQ, hybrid three-repo topology, pipeline packaged as local
CLI / self-hosted service / Docker, license server self-hosted direction.

Still open:

1. npm scope and package rename timing (blocks migration step 8 only).
2. Whether `pro` is distributed via private npm, signed tarball, or both.
3. Whether GIS importers and Cesium stay open (adoption) or move to `pro` (revenue) — the
   largest product decision; see `FEATURE-ENTITLEMENTS.md`.
4. Open-source publication scope of `visoraq-sdk`.
5. Pricing, tiers and trial policy — all tier tables remain PROPOSED.

## 10. Adapter packaging

| Entry | Peer | Content |
|---|---|---|
| `/cesium` | `cesium` (optional) | Cesium camera adapter + overlay |
| `/maplibre` | `maplibre-gl` (optional, planned) | planar adapter, no 3D globe assumptions |
| `/openlayers` | `ol` (optional, planned) | planar adapter |

Rules: one adapter per entry; no adapter code in `/core`; a missing peer fails at the entry
with a clear error, never at import of `/core`. Adapter interface and capability matrix:
`33-MAP-ADAPTER-ARCHITECTURE.md`.

## 11. Data Conversion & Processing packaging

| Artifact | Visibility | Contents | Distribution |
|---|---|---|---|
| `@visoraq/convert` | private (commercial) | adapter registry, job runner, manifest writer | npm/tarball; never imported by the SDK |
| `@visoraq/convert-cli` | licensed download | CLI wrapper, batch mode | tarball or private npm; external tool installation |
| `@visoraq/convert-svc` | enterprise/self-hosted | Docker image + job API | registry image, pinned by digest |
| `@visoraq/enterprise` | customer | on-prem deployment, SSO/audit, custom adapters | registry/tarball |

Rules:
- No converter binaries are bundled into `@visoraq/potree`; the viewer package stays converter-free.
- Default service image contains permissive tools only (PDAL/GDAL/PotreeConverter/CTB/Tippecanoe/
  3d-tiles-tools). A separate "GPL extras" image is opt-in and carries a source offer.
- CLI/service share the adapter protocol and manifest writer, so a job behaves identically in both.
- Converters and their licenses are not part of the SDK's public API; the public contract is the
  job schema + manifest schema.
