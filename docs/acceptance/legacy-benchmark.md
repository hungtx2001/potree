# Legacy build and benchmark baseline — `feature/webodm-sync`

Status: **build recovered; no blocker**. The legacy branch builds without patches on
Node 16, 18, 20 and 24; Node 14 fails only because its bundled npm 6 cannot read the
committed `lockfileVersion: 3`. A CPU/load/heap benchmark against the modern build
was completed on the same fixture, Chromium and software-rendering flags.

- Legacy target: `origin/feature/webodm-sync` @ `4237c94a` (`potree` 1.8.0)
- Modern target: `refactor/npm-package` @ `3824f8d2` (`potree2` 2.0.0-alpha.1)
- Worktree: `/tmp/potree-legacy` (detached HEAD; no branch or commit created)
- Working tree: not committed or pushed. This task added only this doc, the harness
  directory and the benchmark JSON/HTML artifacts; six unrelated `src/*.ts` files show
  concurrent edits from other workspace activity and were not touched here.

## 1. Toolchain diagnosis

### package.json / lockfile

| Item | Legacy value | Consequence |
| --- | --- | --- |
| Package name/version | `potree` 1.8.0, `private: true` | Not publishable; `main` points at `./build/potree/potree.js` |
| Build | `gulp build pack`; `postinstall: npm run build` | `npm ci` always builds; failures surface during install |
| Dependencies | `gulp ^4.0.2`, `gulp-concat ^2.6.1`, `gulp-connect ^5.7.0`, `json5 ^2.1.3`, `rollup ^1.31.1`, `through ~2.3.4` | All build-time; no runtime npm dependencies |
| Dev dependencies | none | Gulp and Rollup are production dependencies |
| Engines | **absent** | Node 7 (`.travis.yml`) is still documented but cannot parse the lockfile |
| Lockfile | `package-lock.json`, `lockfileVersion: 3`, 387 `packages` entries | Requires npm 7+/Arborist; npm 6 (Node 14 default) fails |
| Native deps | none. No `binding.gyp`, no `*.node` files after install | No compiler, prebuild or node-gyp requirement |
| Module format | no `"type"`; `gulpfile.js` is CommonJS, `rollup.config.js` uses ESM and is transpiled by Rollup | Build works as-is |
| CI config | `.travis.yml` pins `node_js: "7"` | Stale; not a usable release environment today |

There is no compatibility patch. The branch's own `package.json`, lockfile and gulpfile
build unmodified. The benchmark page is an untracked harness, not a source change.

### Node version matrix

Each row is a clean `npm ci --foreground-scripts` in `/tmp/potree-legacy` using the
Node distribution's bundled npm. Build is executed by the branch's `postinstall`.

| Node | npm | Result | Evidence |
| --- | --- | --- | --- |
| 14.21.3 | 6.14.18 | **FAIL** | `npm ERR! Cannot read property 'gulp' of undefined` |
| 16.20.2 | 8.19.4 | PASS | `added 382 packages in 7s`; Rollup emitted all four bundles |
| 18.20.8 | 10.8.2 | PASS | `added 382 packages in 7s` |
| 20.19.5 | 10.8.2 | PASS | `added 382 packages in 6s` |
| 24.22.3 (system) | 10.9.4 | PASS | `added 382 packages in 7s`; clean build in 5.54 s wall, 531 MB max RSS |

Node 14 exact failure (full log `/tmp/nodes/install-v14.21.3.log`):

```text
npm WARN prepare removing existing node_modules/ before installation
npm ERR! Cannot read property 'gulp' of undefined
npm ERR! A complete log of this run can be found in:
npm ERR!     /home/ubuntu/.npm/_logs/2026-12-13T07_14_05_918Z-debug.log
```

Root cause: npm 6 does not understand the `packages` map of `lockfileVersion: 3` and
aborts before installing. This is a tooling incompatibility, not a source or algorithm
problem. It is proven by the same lockfile installing cleanly with npm 8/10. Node 14
also predates the branch's committed lockfile, so upgrading Node is the correct fix;
there is no reason to regenerate the lock.

Commands used:

```bash
mkdir -p /tmp/nodes && cd /tmp/nodes
for v in v14.21.3 v16.20.2 v18.20.8 v20.19.5; do
  curl -fsSLO "https://nodejs.org/dist/$v/node-$v-linux-arm64.tar.xz"
  tar -xf "node-$v-linux-arm64.tar.xz"
done

cd /tmp/potree-legacy
for v in v16.20.2 v18.20.8 v20.19.5 v14.21.3; do
  PATH=/tmp/nodes/$v/bin:$PATH npm ci --foreground-scripts
done
```

### Build result on Node 24 (reference environment)

```text
$ cd /tmp/potree-legacy && npm ci && /usr/bin/time -f 'BUILD_WALL=%es MAXRSS=%MKB' npm run build
added 382 packages in 7s
BUILD_WALL=5.54s MAXRSS=531388KB
```

- `build/potree/potree.js`: 2,431,216 bytes (UMD, source map produced)
- `build/potree/` total: 28 MB
- Rollup emits `workers/BinaryDecoderWorker.js` and the three
  `workers/2.0/DecoderWorker*.js` bundles.
- Only warnings are pre-existing circular imports in
  `src/utils.js -> src/utils/Profile.js` and `src/utils.js -> src/utils/Measure.js`.
- Gulp also regenerates `examples/page.html`, `examples/github.html`,
  `resources/icons/index.html` and `build/shaders/shaders.js`; these are build outputs,
  not source edits.

## 2. Browser requirements

Legacy is a classic-script application, not an ES-module package:

- Scripts: jQuery 3.1.1, jQuery UI, Spectrum, `BinaryHeap.js`, Tween, D3, proj4,
  OpenLayers 3, i18next, jsTree, `build/potree/potree.js`, plasio `laslaz.js`.
  Three.js r1xx is bundled inside the UMD build.
- Rendering: the legacy `THREE.WebGLRenderer` creates a **WebGL 1** context
  (`webgl2: false` observed). The modern build requires WebGL 2.
- The harness page was driven in Playwright Chromium **160.0.8195.19** on Linux
  arm64 with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader
  --ignore-gpu-blocklist --enable-precise-memory-info --js-flags=--expose-gc`,
  the same flags as `benchmarks/run.mjs`. This is a software renderer; GPU numbers
  remain `PENDING_PC_VERIFICATION`.

## 3. Benchmark methodology

Fixture: `pointclouds/lion_takanawa/cloud.js` (Potree 1.7 format, 4,911,231 bytes),
served from each worktree. The two copies are byte-identical:
`sha256 304cf3b0c0f0217aa6a7ed33b94eeab1bce2a7b14ae29fba35d84a0b2d24577f`.

Common conditions:

- Chromium 160.0.8195.19, viewport 1280×800, software ANGLE/SwiftShader.
- EDL disabled, point budget 1,000,000, fixture loaded over HTTP.
- **Five interleaved pairs** (legacy then modern in each pair); all table values are
  **medians of the five runs** of each build. The VPS was shared with unrelated
  builds/tests during this session, so the 1-minute load average ranged from 3.55 to
  9.88 on 4 vCPU. Interleaving is the control: both builds saw the same host
  conditions, and absolute wall times are lower than an idle-host run. Do not compare
  these absolute values with the repository's earlier `benchmarks/results/*-vps-*`
  artifacts; use the paired legacy/modern deltas in this document.
- Timing: `performance.now()` around viewer construction, the `loadPointCloud`
  promise, and the first non-zero visible point count. Frame times collected with
  `requestAnimationFrame` for 5 s after a 2.5 s settle. JS heap sampled through
  `performance.memory` after a forced `globalThis.gc()`.
- Cycles: 3 × (remove current point cloud, wait 200 ms, reload, wait 500 ms, sample
  heap). The corrected harness tracks the **currently attached** cloud across cycles
  and asserts 0 clouds after removal and exactly 1 after each add; an earlier version
  removed the original cloud every iteration while prior reloads stayed attached, so
  its cycle numbers measured stacked clouds and are superseded.
- The modern side is the repository's own `benchmarks/run.mjs`; the legacy side uses
  an equivalent untracked page (`docs/acceptance/legacy-harness/legacy-benchmark.html`)
  driven by `run-legacy-benchmark.mjs` with a Python static server.

Commands:

```bash
# Legacy (writes /tmp/legacy-benchmark-results/*.json)
cd /tmp/potree-legacy
cp /home/ubuntu/dev/potree/docs/acceptance/legacy-harness/legacy-benchmark.html examples/

# Five interleaved pairs; load average logged per pair
cd /tmp
for i in 1 2 3 4 5; do
  cat /proc/loadavg
  node /home/ubuntu/dev/potree/docs/acceptance/legacy-harness/run-legacy-benchmark.mjs \
    8099 3 legacy-webodm-sync
  (cd /home/ubuntu/dev/potree && node benchmarks/run.mjs --label legacy-cmp-modern --cycles 3)
  cat /proc/loadavg
done
```

Modern build prerequisite: `cd /home/ubuntu/dev/potree && npm run build`.

### Comparability limits

These are deliberate differences, documented so the numbers are not over-read:

1. **WebGL 1 vs WebGL 2.** Legacy renders through WebGL 1, modern through WebGL 2.
   Both run on the same SwiftShader driver, but the raster path is not identical.
2. **Viewer init scope.** Legacy construction builds its full GUI and DOM; the modern
   harness constructs the headless viewer only. `viewerInitMs` and the absolute heap
   baseline are therefore not like-for-like.
3. **Heap baseline.** The legacy page loads jQuery, D3, proj4, OpenLayers, Spectrum,
   jsTree and the bundled three.js before measurement. Compare the **before→after
   deltas**, not absolute heap values.
4. **Teardown.** Legacy has no `Viewer.destroy()` and no
   `Scene.removeAllPointClouds()`. "End" for legacy means detaching point clouds from
   the scene without disposal, so one canvas remains; modern calls `viewer.destroy()`
   and ends with zero canvases. Cycle growth in legacy is therefore expected and is
   not by itself proof of a leak.
5. Software rendering dominates frame time; these FPS values describe CPU/SwiftShader
   draw cost, not GPU performance.
6. **Host contention.** This is a shared 4-vCPU VPS. Absolute numbers vary with
   concurrent work; the interleaved-pair medians and the paired deltas are the
   comparable output. Run-to-run spread is reported below rather than hidden.

## 4. Results (medians of 5 interleaved runs)

| Metric | Legacy 1.8.0 @4237c94a | Modern 2.0.0-alpha.1 @3824f8d2 | Legacy vs modern |
| --- | ---: | ---: | ---: |
| Viewer init | 203.2 ms | 128.7 ms | +57.9% |
| `loadPointCloud` promise | 696.5 ms | 1005.3 ms | −30.7% |
| First visible points | 1162.5 ms | 998.1 ms | +16.5% (inconclusive) |
| Average FPS (5 s) | 4.75 | 7.54 | −37.0% |
| 1% low FPS | 3.83 | 4.68 | −18.2% |
| p95 frame time | 261.2 ms | 213.8 ms | +22.2% |
| Initial visible points | 3,751 | 3,751 | equal |
| Visible points after settle | 272,768 | 272,768 | equal |
| Visible nodes | 167 | 167 | equal |
| Heap before load | 38.26 MB | 14.38 MB | page stack differs |
| Heap after load | 44.51 MB | 26.20 MB | +6.25 MB vs +11.82 MB growth |
| Heap after teardown/destroy | 50.21 MB | 17.09 MB | teardown semantics differ |
| Canvases remaining | 1 | 0 | legacy has no destroy |

Per-run spread: legacy FPS 3.58–6.73; modern FPS 5.60–10.58. Legacy first-visible
746.9–1359.5 ms; modern first-visible 925.7–1352.6 ms. The first-visible ranges
overlap almost completely; the +16.5% median difference is **not** a reliable
regression signal under this host load.

Load/dispose cycles (single attached cloud, checked by assertion):

| Cycle | Legacy load | Legacy heap | Modern load | Modern heap |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 966 ms | 46.09 MB | 814 ms | 19.39 MB |
| 2 | 612 ms | 48.57 MB | 638 ms | 19.55 MB |
| 3 | 646 ms | 50.27 MB | 614 ms | 19.67 MB |

With the stacking bug fixed, legacy still retains **+4.18 MB** from cycle 1 to cycle 3
while exactly one cloud is attached; modern stays flat (**+0.28 MB**). The first
legacy cycle is slower (966 ms vs 612–646 ms) because it reloads immediately after
detaching the initial cloud; later cycles remain in the 612–646 ms range. The retained
growth is the absence of a disposal API in this harness; treat it as a compatibility
gap to investigate before relying on long-lived legacy sessions, not as a proven leak.

Interpretation for release decisions:

- Legacy **loads the fixture faster** on this CPU/software setup (696.5 vs 1005.3 ms,
  −30.7%), likely because the modern loader does more work (new decoders/worker
  pipeline) while the legacy loader is tuned for Potree 1.x octrees.
- Legacy **renders slower under SwiftShader** (−37.0% average FPS, +22.2% p95) and has
  no teardown path. GPU behavior is unmeasured.
- First-visible is effectively tied in this contended session; do not claim a legacy
  win or loss there.
- Absolute memory cannot be compared across the two pages; relative growth after load
  is smaller in legacy (+6.25 MB vs +11.82 MB), while per-cycle retention and
  end-state cleanup are worse because the API does not exist.

## 5. Blocker status and release impact

- **Build blocker: resolved.** No patch, no lockfile edit, no native toolchain, no
  algorithm changes. Node 16+ (tested 16/18/20/24) builds the branch as committed.
- **Node 14:** blocked by npm 6 vs `lockfileVersion: 3`. Fix by using Node 16+ /
  npm 8+; do not regenerate the lockfile for npm 6. If the legacy line must support
  Node 14, add `"engines": { "node": ">=16" }` and update `.travis.yml`, which still
  advertises Node 7.
- **Release risk:** `postinstall` builds on every install, so a consumer/CI install
  needs the full Gulp/Rollup toolchain. `gulp@4` and `rollup@1` are EOL; they work on
  Node 24 but receive no fixes. Browser surface is classic-script + WebGL 1, so this
  line cannot be consumed like the modern `potree2` ESM package.
- **Verification left:** GPU/hardware-accelerated numbers remain
  `PENDING_PC_VERIFICATION`, matching the repository's own benchmark policy. No
  working-branch files were modified, committed or pushed.

## Appendix — artifacts

- Legacy JSON (five interleaved runs, all `passed: true`):
  `/tmp/legacy-benchmark-results/legacy-webodm-sync-2026-12-13T07-29-44-086Z.json`,
  `...07-30-21-849Z.json`, `...07-30-55-957Z.json`, `...07-32-58-608Z.json`,
  `...07-33-31-526Z.json`
- Modern JSON (five interleaved runs, all `passed: true`):
  `benchmarks/results/2.0.0-alpha.1-legacy-cmp-modern-2026-12-13T07-30-04-743Z.json`,
  `...07-30-39-578Z.json`, `...07-31-12-910Z.json`, `...07-33-15-042Z.json`,
  `...07-33-49-015Z.json`
- Host load log: `/tmp/interleaved-load.log`
- Harness (untracked, not committed):
  `docs/acceptance/legacy-harness/legacy-benchmark.html`,
  `docs/acceptance/legacy-harness/run-legacy-benchmark.mjs`
- Install logs: `/tmp/nodes/install-v{14.21.3,16.20.2,18.20.8,20.19.5}.log`,
  `/tmp/nodes/install-v24.log`, `/tmp/nodes/build-v24.log`
