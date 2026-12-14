# Release readiness: dependency portability, package and docs

Repo `/home/ubuntu/dev/potree`, branch `refactor/npm-package`, baseline `e371c1af`.
Scope: `package.json`, `package-lock.json`, `scripts/**`,
`tests/browser/camera-cesium.spec.ts`, `README.md`, `docs/ARCHITECTURE.md`,
`docs/LIFECYCLE.md`, `docs/release/GPU-ACCEPTANCE.md`.
No `src/**` changes in this task.

## Environment coupling removed

- The N09 fixture no longer uses `/tmp/cesiumpkg` or an absolute runtime path.
  `tests/browser/camera-cesium.spec.ts` resolves the runtime from the shared
  helper below, which defaults to `<repo>/.cache/cesium` (gitignored) and honors
  `POTREE_CESIUM_VERSION` / `POTREE_CESIUM_CACHE`.
- `scripts/cesium-runtime.mjs` provisions Cesium with
  `npm install cesium@<version> --ignore-scripts --no-save --no-audit --no-fund --prefix <cache>`
  into a private temp directory, verifies `Build/Cesium/Cesium.js`, then renames
  the finished tree into place. It never mutates the repository `node_modules`,
  never calls shell `tar`, and needs no OS-specific path.
- Windows: npm executes through `npm-cli.js` (`process.execPath`) so cache paths
  containing spaces survive; fallback for direct invocation is `npm.cmd` with
  `shell: true`. Cache layout on Windows:
  `.cache\cesium\cesium-1.127.0\node_modules\cesium\Build\Cesium`.
- Missing runtime is a **failure, not a skip**: N09 fails in `test.beforeAll`
  with the exact command to run.

Provisioning and N09 verification (Linux, clean cache path):

```sh
rm -rf /tmp/potree-cesium-clean
POTREE_CESIUM_CACHE=/tmp/potree-cesium-clean node scripts/cesium-runtime.mjs
# [cesium] installing 1.127.0 into /tmp/potree-cesium-clean/cesium-1.127.0
# added 41 packages in 3s
# /tmp/potree-cesium-clean/cesium-1.127.0/node_modules/cesium/Build/Cesium

# Idempotent second run (no output except path):
POTREE_CESIUM_CACHE=/tmp/potree-cesium-clean node scripts/cesium-runtime.mjs

# Path with spaces through the documented npm script:
POTREE_CESIUM_CACHE="/tmp/potree cesium cache" npm run cesium:prepare
# added 41 packages in 11s  → same Build/Cesium path

# Missing runtime fails clearly instead of skipping:
POTREE_CESIUM_CACHE=/tmp/potree-cesium-empty \
  npx playwright test -c tests/browser/playwright.config.ts camera-cesium.spec.ts --grep N09
# Error: Cesium 1.127.0 runtime missing at
# /tmp/potree-cesium-empty/cesium-1.127.0/node_modules/cesium/Build/Cesium.
# Provision it with: npm run cesium:prepare
```

Browser result with the provisioned runtime:

```sh
npm run build
POTREE_CESIUM_CACHE=/tmp/potree-cesium-clean \
  npx playwright test -c tests/browser/playwright.config.ts camera-cesium.spec.ts
# 7 passed (39.7s) — N05 ×1, N07 ×2, N08 ×3, N09 ×1
```

Scripts added: `cesium:prepare`, `test:cesium`; `test:browser` now builds,
provisions Cesium, then runs Playwright, so a fresh checkout cannot silently
lose N09. `gpu:probe` prints the Chromium WebGL renderer.

## Package audit

`package.json` additions: `!resources/icons/index.html`,
`!resources/icons/matcap/**`, `!resources/models/**`, `!resources/shapefiles/**`
in `files` (dev gallery, duplicate matcap icon set and sample model/shapefile
datasets are not published). `package-lock.json` root name corrected from
`potree2` to `@hungtx2001/potree`; no dependency versions changed.

| Command | Result |
| :--- | :--- |
| `npx publint` | `All good!` |
| `npx attw --pack . --profile esm-only --exclude-entrypoints @hungtx2001/potree/css` | exit 0; root/core/react/cesium/package.json: `node16 (from ESM)` green, `bundler` green. `node10` and `node16 (from CJS)` are ignored by the esm-only profile (ESM-only package; CJS needs dynamic import) |
| `npm pack --ignore-scripts --pack-destination /tmp/potree-pack` | `3.9 MB` package, `7.6 MB` unpacked, `352 files`, shasum `6fd7f7f82a15827145e416f128b746fc100cef86` |
| Tarball content audit | zero matches for pointcloud/dataset, `.map`, `.cache`, tests, examples, `.ts` sources, `tsconfig`, `vite`, `.git`, `node_modules`, `.tgz`, `.log`, `index.html`, `resources/models`, `resources/shapefiles`, `icons/matcap` |
| Top-level tarball entries | `LICENSE`, `README.md`, `package.json`, `dist/` (182 files), `resources/` (167 files) |
| Required files | `dist/{potree,core,react,cesium}.{js,d.ts}`, `dist/potree.css`, `package.json` present |

Fresh install from that tarball in `/tmp/potree-fresh2`:

```sh
npm install --ignore-scripts --no-audit --no-fund --dry-run \
  /tmp/potree-pack/hungtx2001-potree-2.0.0-alpha.1.tgz three@0.186.1
# add @hungtx2001/potree 2.0.0-alpha.1, add three 0.186.1, added 24 packages

npm install --ignore-scripts --no-audit --no-fund \
  /tmp/potree-pack/hungtx2001-potree-2.0.0-alpha.1.tgz three@0.186.1
node --input-type=module -e "const m=await import('@hungtx2001/potree/core'); console.log(m.runtime.version)"
# core import OK, version 2.0
node --input-type=module -e "console.log(import.meta.resolve('@hungtx2001/potree/css'))"
# file:///tmp/potree-fresh2/node_modules/@hungtx2001/potree/dist/potree.css
```

Declarations from the installed tarball (with `three`, `@types/three`,
TypeScript 5.6) importing `@hungtx2001/potree`, `/core`, `/react`, `/cesium`:
`npx tsc --noEmit --moduleResolution bundler --target es2022` → exit 0.

`npm ci --dry-run --ignore-scripts` in the repo resolves from the lockfile
(`added 65 packages`, exit 0). `npm ci` itself was not run in the shared
worktree to avoid disturbing other workers.

## Release gates

| Gate | Command | Result |
| :--- | :--- | :--- |
| Typecheck (own scope) | `tsc --noEmit -p tsconfig.verify.json` (root config minus `tests/consumer`) | PASS, exit 0 |
| Typecheck (full tree, final) | `npm run typecheck` | PASS, exit 0 on the integrated tree |
| Unit | `npm test` | PASS, 62 files / 379 tests |
| Build | `npm run build` | PASS, ESM entries + declarations + workers + scoped CSS |
| Package validation | `npm run package:validate` | PASS (publint + attw, exit 0) |
| Camera/Cesium browser spec | see above | PASS 7/7 including N09 |
| Dev examples | `npx vite --port 5199` then GET each page | `examples/{modern_viewer,react_demo,standalone_core}.html` and `/src/{,core/,react/}index.ts` all HTTP 200 |

`tsc --noEmit -p tsconfig.build.json` is not a release gate (it omits the Node
types the build needs and reports `NodeJS` in `src/viewer/profile.ts`); the
shipped build and declaration generation both pass.

## Docs

- `README.md`: added Public API/events reference, Cesium runtime provisioning,
  browser-test commands, Windows cache path, GPU-probe note, release-doc links;
  corrected lifecycle/display/serialization method names to the shipped API.
- `docs/ARCHITECTURE.md`: removed nonexistent CJS outputs, documented ESM-only
  tarball boundary and `resources/` exclusion list.
- `docs/LIFECYCLE.md`: removed duplicated destroy bullet.
- `docs/release/GPU-ACCEPTANCE.md`: Windows physical-GPU procedure
  (`scripts/gpu-probe.mjs --require-hardware`, then `npm run test:browser` with
  `POTREE_BROWSER_GPU=1`), evidence table, and explicit software-WebGL warning.

## GPU status

Physical GPU: **NOT RUN**. `node scripts/gpu-probe.mjs` on this Linux host
reports:
`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)`.
This is software WebGL evidence only and does not satisfy GPU acceptance.

## Pending outside this task

- `tests/consumer/**` compatibility matrix and
  `docs/functional-audit/agents/consumer-integration-completion.md` (other
  worker) were not present when this report was written.
- `docs/functional-audit/agents/package-assets-completion.md` (other worker)
  was not present.
- Windows physical-GPU run: prepared in `docs/release/GPU-ACCEPTANCE.md`, not
  executed; do not mark PASS.
