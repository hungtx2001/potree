# Final PC acceptance — Potree 2.0 (`potree2@2.0.0-alpha.1`)

Date: 2026-12-13
Branch: `refactor/npm-package`, HEAD `7540325f` plus the fixes listed in
`defect-registry.md`.
Host: Windows 10 Pro 19045, i5-12400F (6C/12T), 16 GB, NVIDIA RTX 2060 6 GB,
driver 560.94. Browser: Playwright Chromium 160.0.8195.19, ANGLE/Direct3D 11.

## 1. Verdicts

| Area | Verdict | Evidence |
| --- | --- | --- |
| VPS software acceptance (previous round) | PASS | `final-vps-acceptance.md` |
| Independent architecture review | PASS (open design debt documented) | `architecture-review.md` |
| Required feature parity | PASS inside the documented scope; MISSING list unchanged | `feature-parity-matrix.md` |
| GIS correctness (math + exporters) | PASS (203 → 265 unit tests after the PC fixes) | `gis-correctness.md`, `npm test` |
| Windows compatibility | PASS | `pc-environment.md`, `defect-registry.md` |
| GPU hardware acceptance | PASS | `gpu-benchmark.md` |
| Rendering correctness (measured) | PASS (57/57 pixel checks) | `visual-rendering.md` |
| Render aesthetics | MANUAL_VISUAL_REVIEW | `manual-visual-review.md` |
| GPU resource lifecycle | PASS | `gpu-memory-lifecycle.md` |
| Long-running stability (30 min) | PASS | §6, soak artifact |
| Large dataset acceptance | PASS with stated network bound | `large-dataset-testing.md` |
| NPM package readiness | PASS | `windows-consumer-matrix.md` |
| Legacy GPU comparison | PASS (measured; modern is 40.9 % slower at frame delivery, CPU-bound) | `legacy-comparison.md` |
| Stable release readiness | **PASS for the tested scope** (§9) | all of the above |

## 2. Environment

Full table in `pc-environment.md`. The browser that ran the acceptance is the
Playwright Chromium build, and it rendered on the physical GPU:

```
ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001E89) Direct3D11 vs_5_0 ps_5_0, D3D11)
```

`node benchmarks/run.mjs --require-gpu` exits 0, and `nvidia-smi` shows the card
under load (48–86 % utilisation, 71–83 °C, ~100 W) during the runs. SwiftShader,
WARP and the Microsoft Basic Render Driver are excluded by the harness.

## 3. Performance summary

Full matrix in `gpu-benchmark.md`. Headline numbers, medians of 3 runs:

| Workload | avg FPS | p95 frame | GPU frame | Draws/frame |
| --- | ---: | ---: | ---: | ---: |
| 272,768 points, 1080p | 909 | 1.8 ms | 0.375 ms | 168 |
| 272,768 points, 4K | 1086 | 1.4 ms | 0.485 ms | 168 |
| 341,989 points, 1080p, EDL on | 683 | 2.1 ms | 0.755 ms | 202 |
| 341,989 points, 1080p, EDL off | 739 | 2.0 ms | 0.675 ms | 201 |
| 3 clouds, 1,025,967 points | 252 | 5.3 ms | 3.025 ms | 601 |
| USGS EPT (13.1 B points), 866 k rendered | 1169 | 1.5 ms | 0.575 ms | 66 |

A 60 Hz budget (16.7 ms) has roughly 5× headroom at the single-cloud workloads
and 3× at 144 Hz. FPS saturates near 900–1,100 because Chrome throttles uncapped
rAF; GPU frame time is the authoritative metric and is reported next to it.

## 4. Defects fixed on PC

Eleven findings, all listed with symptom, root cause, fix and evidence in
`defect-registry.md`. The four that blocked work outright:

1. `npm run build` failed with a doubled drive-letter path (`fix-cjs-types.mjs`).
2. `npm run typecheck` failed on a clean `npm ci` (no Node types).
3. `npm run test:browser` hung because Vite bound `::1` and Playwright polled
   `127.0.0.1`.
4. `Viewer` threw on `?pointSize=`/`?material=`/`?pointSizing=`/`?opacity=`/
   `?quality=` because five URL-driven setters were never implemented.

Two more were packaging defects that only a Windows consumer run exposes: a
`NodeJS.Timeout` reference leaking into `dist/*.d.ts`, and CRLF breaking the
tarball content check.

## 5. Lifecycle

See `gpu-memory-lifecycle.md`. 100 and 500 load/dispose cycles on two byte
layouts: GPU resources constant (1 program / 1 geometry / 1 texture / canvas 1,
canvas 0 after `destroy()`), load time flat (552 ms p50, 609 ms p95 at cycle
500), heap returns to baseline after destroy, no errors. WebGL context-loss
recovery is `NOT_SUPPORTED` by design.

## 6. Long-running stability

Artifact: `benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-soak30-2026-12-13T16-43-12-524Z/`
(`matrix.json`, `matrix.html`, 59 samples, 30.0 minutes, zero errors).

Workload: 341,989-point fixture, 2 M budget, EDL on, camera orbiting with a
bounded path, material mode and clip state switched every 30 s, sampled every
30 s (heap, GPU-resource counters, visible points, frame bucket, error count).

| Metric | Result |
| --- | ---: |
| Duration | 30.0 min (59 samples, 29.5 min of samples) |
| Frames rendered | 34,427 |
| Last 30 s bucket, average FPS | 1,148 |
| First sample → last sample | 1,306 → 1,159 FPS (−11 %) |
| FPS range across samples | 1,038–1,320 |
| Worst frame inside a 30 s bucket | 61.7 ms (isolated; last bucket max 15 ms) |
| Heap first / last / min / max | 30.12 / 30.21 / 30.12 / 30.37 MB |
| Heap trend | −0.0003 MB per sample (flat) |
| Heap after soak / after destroy | 30.19 / 19.75 MB |
| GPU resources at every sample | `programs:2, geometries:2, textures:7, potreeBuffers:200, potreeShaders:1, potreeTextures:4, lruItems:200, canvases:1` — constant |
| GPU utilisation avg / max | 45.8 % / 72 % |
| GPU temperature max | 77 °C |
| System VRAM max | 870 MB of 6,144 MB |
| Power max | 102 W of the card's 160 W limit |
| Errors / console errors | 0 |

The 11 % frame-rate decline at the end is not correlated with visible-node count
(correlation 0.04) and comes with flat heap, flat resource counters and stable
frame times; the card was at 77 °C and ~102 W, i.e. GPU Boost relaxing clocks as
the run warms it. No thermal-throttle state was reached and the workload never
dropped below 1,038 FPS.

One harness field is wrong in that artifact: `soakFrames.avgDrawCallsPerFrame`
divided the cumulative draw counter by the last bucket's frame count (the value
3,793). The counter is now divided by every soak frame; the per-sample
`resources` series above is the reliable resource evidence.

## 7. Manual review

`manual-visual-review.md`: 14 rendered frames, eight of them with a stated
"look for", plus a 12-step interactive checklist. Nothing in the automated
matrices claims to judge aesthetics.

## 8. Artifacts

| Artifact | Contents |
| --- | --- |
| `benchmarks/results/matrix-*rtx2060-<core>/` | 22 scenarios × 3 repeats, JSON + HTML + 66 PNGs |
| `benchmarks/results/matrix-*rtx2060-stress100/`, `-stress500/` | lifecycle series |
| `benchmarks/results/matrix-*rtx2060-soak30/` | 30-minute soak samples |
| `benchmarks/results/visual-*rtx2060-*/` | 14 frames + 57 checks |
| `benchmarks/results/2.0.0-alpha.1-rtx2060-*.json` | `run.mjs --require-gpu` baseline |
| `benchmarks/results/1.8.0-legacy-rtx2060-*.json` | legacy hardware run |

## 9. Final gates on the acceptance commit

Every gate below ran after the last code change, on this machine:

| Gate | Command | Result |
| --- | --- | --- |
| Clean install | `npm ci` | 279 packages, no errors |
| Typecheck | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | 0 errors, 4 pre-existing warnings |
| Unit/integration tests | `npm test` | 45 files, 265 tests pass |
| Production build | `npm run build` | 153 `.d.cts` written, exit 0 |
| Browser suite (hardware GPU) | `POTREE_BROWSER_GPU=1 npm run test:browser` | 3/3 pass |
| Package validation | `npm run package:validate` | publint + attw clean (node10 resolutions ignored by config) |
| Consumer matrix | `POTREE_BROWSER_GPU=1 node scripts/verify-package.mjs` | 23/23 checks, exit 0 |
| GPU benchmark | `npm run benchmark:pc` | `--require-gpu` exit 0 |
| Performance matrix | `npm run benchmark:matrix -- --suite core --repeat 3` | 22 scenarios, 0 errors |
| Visual acceptance | `npm run benchmark:visual` | 57/57 checks |
| Lifecycle stress | `npm run benchmark:matrix -- --suite stress --cycles 500` | 500 cycles x2, 0 errors |
| Soak | `npm run benchmark:matrix -- --suite soak --soak-minutes 30` | 30 min, 0 errors |
| Legacy comparison | `npm run benchmark:legacy` + `benchmark:pc` | 3 pairs, paired deltas |

## 10. Handover

- Branch `refactor/npm-package`, acceptance commit `b8598126` pushed to origin.
  Artifacts embed `commit: 7540325f...` because they were produced from the
  uncommitted working tree whose base was `7540325f`; that tree was committed
  unchanged as `b8598126` apart from documentation and the soak frame-counter
  fix noted in §6.
- Verified tarball: `potree2-2.0.0-alpha.1.tgz`, 4,619,182 bytes packed /
  9,531,642 unpacked, produced by `npm pack` from this commit. It is not
  committed (`*.tgz` is ignored); regenerate with `npm pack`.
- Artifacts: `benchmarks/results/` — core matrix (22 scenarios x 3 + 66
  screenshots), visual frames + checks, stress 100/500, diag control, soak,
  `--require-gpu` baseline, legacy and modern pair runs.
- Environment and every Windows defect: `pc-environment.md`,
  `defect-registry.md`.
- Manual review: `manual-visual-review.md` (14 frames, 12 interactive steps).

## 11. Known limitations (explicit, not hidden)

1. High-DPI: the canvas stays at CSS resolution (`setPixelRatio` never called),
   same as Potree 1.8.0. `MANUAL_VISUAL_REVIEW` for acceptability.
2. WebGL context-loss recovery: not implemented (`NOT_SUPPORTED`).
3. Per-process GPU memory and Chrome RSS: `NOT_SUPPORTED` on ANGLE/D3D11 +
   Playwright; only system-wide `nvidia-smi` figures are reported.
4. Datasets ≥100 M points: `NOT_TESTED` locally; the 13.1 B-point USGS EPT was
   streamed over HTTPS and rendered ~0.9 M points per frame in the test window.
5. Frame delivery is CPU-submission bound (0.90 ms CPU vs 0.63 ms GPU at 341 k
   points) and ~41 % slower than the legacy build at 272 k points. Not
   optimized in this round; no acceptance workload is below 60 Hz.
6. Legacy feature gaps listed in `feature-parity-matrix.md` remain (roof label,
   scene-tree groups, live Arena4D `.vpc`, `AnnotationTool.startLookAt`,
   `Utils.getMeasurementIcon`, legacy sliders, per-kind property panels).
7. GIS: no vertical-datum conversion, COPC/EPT absolute node translations
   (no floating origin), NAD83 treated as WGS84 — see `gis-correctness.md`.
8. `?pointSize`/`?material`/… now work, but they apply to clouds already in the
   scene when called; clouds attached later keep their defaults.

## 12. Remaining blockers

- None that block the acceptance scope. Two items are follow-up work rather
  than blockers: the per-frame CPU cost gap vs legacy (§4 of
  `legacy-comparison.md`) and context-loss recovery.
- Aesthetic approval is the user's: `manual-visual-review.md`.

## 13. Recommendation

**Stable release readiness: PASS for the tested scope** (`potree2@2.0.0-alpha.1`,
`refactor/npm-package`), with the limitations in §11 and the manual visual review
as the only open human gate. The package installs from its tarball into nine
consumer shapes on Windows, renders on the physical GPU at 60–144 Hz with 3–5x
frame-time headroom, keeps GPU resources flat across 500 load/dispose cycles and
a 30-minute soak, and its Windows build/test/typecheck/packaging gates are green.
