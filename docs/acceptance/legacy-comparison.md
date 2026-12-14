# Legacy comparison — `feature/webodm-sync` (Potree 1.8.0) vs `refactor/npm-package` (2.0.0-alpha.1)

Date: 2026-12-13
Host: RTX 2060, i5-12400F, Windows 10, Chromium 160 (ANGLE/Direct3D 11)

## 1. Status

The VPS round recovered the legacy build and produced a software-rendered
comparison (`legacy-benchmark.md`). This round repeats it on the physical GPU,
on a separate Git worktree, with the same dataset, viewport, browser flags and
camera.

- Legacy: `origin/feature/webodm-sync` @ `4237c94a`, `potree` 1.8.0,
  worktree `D:\DuAn\potree-legacy`, built by its own `npm ci`
  (`gulp build pack`, 382 packages, 16 s on Node 24).
- Modern: this branch at HEAD, `potree2@2.0.0-alpha.1`, `dist/` from
  `npm run build`.
- Dataset: `pointclouds/lion_takanawa/cloud.js` (272,768 visible points).
- Page: each tree's own benchmark page, same structure — `new Viewer` /
  `Potree.loadPointCloud`, `fitToScreen`, settle, 5 s frame window, 3
  load/dispose cycles.
- Browser flags (identical for both): `--enable-precise-memory-info
  --ignore-gpu-blocklist --enable-gpu-rasterization --disable-frame-rate-limit
  --disable-gpu-vsync --js-flags=--expose-gc`.
- Viewport 1280×800, device pixel ratio 1.

The legacy page cannot be compared on teardown: Potree 1.8 has no
`Viewer.destroy()` and no `Scene.removeAllPointClouds(dispose)`; detaching leaves
one canvas and the scene alive.

## 2. VPS reference (software renderer, medians of 5 interleaved runs)

From `legacy-benchmark.md`, kept here so the PC numbers are never confused with
SwiftShader results:

| Metric | Legacy | Modern |
| --- | ---: | ---: |
| Viewer init | 203.2 ms | 128.7 ms |
| Load promise | 696.5 ms | 1005.3 ms |
| First visible | 1162.5 ms | 998.1 ms |
| Average FPS | 4.75 | 7.54 |
| p95 frame | 261.2 ms | 213.8 ms |
| Visible points | 272,768 | 272,768 |

Under SwiftShader the modern build rendered faster but loaded slower. Neither
number says anything about GPU behaviour, which is what the rest of this file
measures.

## 3. PC hardware results (medians of 3 interleaved pairs)

Each pair runs the legacy page and then the modern page on the same machine, so
thermal drift and background load hit both sides.

| Metric | Modern 2.0.0-alpha.1 | Legacy 1.8.0 | Modern vs legacy |
| --- | ---: | ---: | ---: |
| Viewer init | 44.6 ms | 45.7 ms | −2.4 % (tie) |
| `loadPointCloud` promise | 59.4 ms | 57.3 ms | +3.7 % (tie) |
| First visible points | 186.4 ms | 155.9 ms | +19.6 % slower |
| Average FPS | 1,291 | 2,185 | **−40.9 %** |
| 1 % low FPS | 833 | 1,429 | −41.7 % |
| Median frame | 0.80 ms | 0.40 ms | +0.40 ms |
| p95 frame | 0.90 ms | 0.70 ms | +0.20 ms |
| Max frame | 1.90 ms | 1.70 ms | +0.20 ms |
| Visible points | 272,768 | 272,768 | equal |
| Heap after load | 28.61 MB | 43.49 MB | −34 % |
| Cycle-1 load | 525 ms | 522 ms | tie |
| Canvas after teardown | 0 | 1 | legacy has no `destroy()` |

Per-run spread: modern 1,286–1,309 FPS; legacy 2,141–2,217 FPS. The ordering is
stable across all three pairs; the gap is not noise.

## 4. Why the modern build is slower at frame delivery

The GPU is not the bottleneck. For the modern build at 341,989 points and
1080p (`gpu-benchmark.md` §4): frame delta 1.00 ms, viewer loop CPU (update +
render submission) 0.90 ms, GPU frame 0.63 ms. The loop is CPU-submission bound.

The legacy page renders the same 272,768 points in 0.40 ms per frame, i.e. its
CPU submission cost is roughly half. Candidate causes, none of which were
changed in this round:

1. Modern `Viewer.loop()` runs `update()` (input, annotation, tool, camera and
   stats work) plus `render()` through three r160+, which validates more state
   per draw than the r121 used by 1.8.0.
2. The modern page renders the background gradient scene and the overlay scene
   in addition to the point-cloud pass; the legacy page's background is a plain
   clear.
3. WebGL 2 vs WebGL 1 driver path (ANGLE compiles the same shaders differently).

Both are far above 60 Hz and 144 Hz at this workload, so no optimization was
applied: the acceptance target is interactive stability, and the GPU frame time
(0.63 ms) shows the engine itself is cheap. Reducing per-frame submission cost is
legitimate follow-up work, not a blocker.

## 5. What this comparison does not say

- It does not compare the full GUI cost: the legacy page constructs the entire
  Potree 1.8 sidebar/menu DOM, the modern page constructs a headless viewer.
  This makes the legacy numbers *better* here, not worse.
- Teardown is not comparable by construction: 1.8.0 has no destroy API, so its
  heap stays at 43.5 MB and one canvas remains.
- Absolute load times differ from the VPS run (105 ms vs 60 ms warm cache here);
  only the paired deltas are meaningful.
- Legacy was not modified to gain an advantage; it is the branch as committed
  (`4237c94a`), built by its own toolchain on Node 24.

## 6. Artifacts

- `benchmarks/results/1.8.0-legacy-rtx2060-pair{1,2,3}-*.json` (plus the single
  `1.8.0-legacy-rtx2060-*.json` exploratory run).
- `benchmarks/results/2.0.0-alpha.1-rtx2060-pair{1,2,3}-*.json`.
- Legacy worktree: `D:\DuAn\potree-legacy` (detached at `4237c94a`, `gulp build`
  via `npm ci`), harness `benchmarks/legacy.mjs` + the untracked
  `examples/legacy-benchmark.html` copied from `docs/acceptance/legacy-harness/`.
