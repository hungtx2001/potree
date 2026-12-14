# GPU hardware benchmark — Potree 2.0

Date: 2026-12-13
Branch `refactor/npm-package`, HEAD `7540325f`
GPU: NVIDIA GeForce RTX 2060 6 GB, driver 560.94
Browser: Playwright Chromium 160.0.8195.19, ANGLE/Direct3D 11 (`vs_5_0 ps_5_0`), WebGL 2

Every number below is a hardware measurement. The VPS artifacts in the same
directory are SwiftShader runs and are **not** comparable; they are labelled
`-vps-*` and never mixed into these tables.

## 1. Method

- Harness: `benchmarks/matrix.mjs` driving `tests/browser/benchmark-main.js`.
  One fresh page per scenario, so a previous scene cannot warm the next one.
- Frames are uncapped (`--disable-frame-rate-limit --disable-gpu-vsync`). The
  panel reports 143 Hz, so a vsync-locked rAF would quantise every frame at
  ~6.9 ms and hide all GPU headroom.
- Draw calls and points are counted on the WebGL context (`drawArrays` /
  `drawElements` patched on the context). three's `renderer.info` is useless
  here because Potree issues raw GL draws.
- GPU frame time is a `EXT_disjoint_timer_query_webgl2` query wrapped around the
  viewer's `render()`.
- Sensors: `nvidia-smi` sampled at 1 Hz, sliced to the scenario window.
- Each scenario runs 3 times; tables show the median and the min–max spread.
- Warm-up precedes measurement; the local fixture is served from disk, the
  remote EPT over HTTPS from the public USGS bucket.

Dataset ceiling: `pointclouds/lion_takanawa` (POC) exposes 272,768 points,
`pointclouds/lion_takanawa_las` 341,989 points. The local fixture therefore
**cannot** exercise a 2 M–20 M point budget; those rows prove that the budget
setting does not change rendered work on a saturated fixture, not that the GPU
can sustain 20 M points. Large budgets are exercised in section 5 over the
network.

## 2. Results — resolution and budget

Median of 3 runs; FPS is frame delivery, GPU ms is the render cost of one frame.

| Scenario | Viewport | Budget | Rendered points | Nodes | avg FPS (min–max) | 1% low | p50 / p95 / p99 (ms) | GPU ms | Draw/frame |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| baseline-720p | 1280×720 | 1 M | 272,768 | 167 | 827 (780–846) | 345 | 1.2 / 2.0 / 2.9 | 0.371 | 168 |
| baseline-1080p | 1920×1080 | 1 M | 272,768 | 167 | 909 (874–970) | 400 | 1.1 / 1.8 / 2.5 | 0.375 | 168 |
| baseline-1440p | 2560×1440 | 1 M | 272,768 | 167 | 909 (798–1070) | 400 | 1.1 / 1.6 / 2.5 | 0.404 | 168 |
| baseline-2160p | 3840×2160 | 1 M | 272,768 | 167 | 1086 (1037–1113) | 417 | 0.9 / 1.4 / 2.4 | 0.485 | 168 |
| budget-500 k | 1920×1080 | 500 k | 341,989 | 200 | 678 (614–851) | 333 | 1.5 / 2.4 / 3.0 | 0.647 | 201 |
| budget-1 M | 1920×1080 | 1 M | 341,989 | 200 | 727 (671–817) | 303 | 1.4 / 2.3 / 3.3 | 0.688 | 201 |
| budget-2 M | 1920×1080 | 2 M | 341,989 | 200 | 817 (814–818) | 455 | 1.2 / 1.7 / 2.2 | 0.646 | 201 |
| budget-3 M | 1920×1080 | 3 M | 341,989 | 200 | 811 (668–826) | 455 | 1.2 / 1.7 / 2.2 | 0.752 | 201 |
| budget-5 M | 1920×1080 | 5 M | 341,989 | 200 | 830 (654–839) | 455 | 1.2 / 1.7 / 2.2 | 0.643 | 201 |
| budget-10 M | 1920×1080 | 10 M | 341,989 | 200 | 629 (612–728) | 263 | 1.6 / 2.7 / 3.8 | 0.692 | 201 |
| budget-20 M | 1920×1080 | 20 M | 341,989 | 200 | 661 (652–723) | 286 | 1.5 / 2.6 / 3.5 | 0.745 | 201 |

Resolution and budget do not change rendered work on these fixtures (all rows
render the same visible set), so the FPS spread is browser frame-delivery noise,
not a GPU scaling result. The GPU cost itself grows only with the 4K clear:
0.371 ms → 0.485 ms from 720p to 2160p.

The 500 k row renders 341,989 points, which is *under* the configured budget —
configured budget and rendered points are reported separately for exactly this
reason.

## 3. Results — modes, motion, overlays

| Scenario | avg FPS (min–max) | 1% low | p95 / p99 (ms) | GPU ms | Draw/frame | Rendered points |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| edl-off | 739 (709–764) | 400 | 2.0 / 2.5 | 0.675 | 201 | 341,989 |
| edl-on | 683 (620–690) | 385 | 2.1 / 2.6 | 0.755 | 202 | 341,989 |
| edl-strength-1.5 | 711 (686–714) | 400 | 2.1 / 2.5 | 0.720 | 202 | 341,989 |
| size-fixed | 722 (712–737) | 357 | 2.1 / 2.8 | 0.702 | 201 | 341,989 |
| size-attenuated | 656 (597–807) | 263 | 2.6 / 3.8 | 0.762 | 201 | 341,989 |
| size-adaptive | 607 (581–646) | 333 | 2.6 / 3.0 | 0.796 | 201 | 341,989 |
| attr-rgba | 677 (640–752) | 278 | 2.5 / 3.6 | 0.746 | 201 | 341,989 |
| attr-intensity | 716 (396–764) | 313 | 2.1 / 3.2 | 1.202 | 201 | 341,989 |
| attr-elevation | 718 (694–725) | 400 | 2.0 / 2.5 | 0.726 | 201 | 341,989 |
| attr-classification | 670 (655–689) | 312 | 2.5 / 3.2 | 0.468 | 201 | 341,989 |
| motion-orbit | 850 (742–923) | 370 | 2.0 / 2.7 | 0.276 | 109 | 198,659 |
| motion-zoom | 757 (685–879) | 370 | 2.0 / 2.7 | 0.596 | 201 | 341,989 |
| motion-fly | 648 (597–693) | 294 | 2.6 / 3.4 | 0.774 | 201 | 341,989 |
| clip-active | 659 (536–865) | 303 | 2.5 / 3.3 | 0.625 | 201 | 341,989 |
| tools-active (measurement + annotation) | 732 (600–744) | 333 | 2.1 / 3.0 | 0.784 | 201 | 341,989 |
| multi-cloud-2 | 381 (380–406) | 172 | 2.8 / 5.8 | 1.986 | 401 | 683,978 |
| multi-cloud-3 | 252 (251–274) | 128 | 4.1 / 7.8 | 3.025 | 601 | 1,025,967 |

- EDL costs ~8 % frame delivery and +0.08 ms GPU time (0.675 → 0.755 ms) at this
  workload; strength 1.5 is not measurably worse.
- Attenuated/adaptive point sizing cost 9–16 % frame delivery against fixed size.
- Multi-cloud scaling is linear: each additional cloud adds one draw batch per
  visible node and roughly +1 ms GPU time per cloud.
- `motion-orbit` renders fewer points because orbiting around the pivot changes
  screen-space error and drops one LOD level — expected, and why rendered points
  are reported per scenario.

The earlier `motion-pan` row is excluded from this table: the first driver
translated the camera away from the cloud and measured an empty view (15 draw
calls). The driver was replaced with a bounded lateral sweep; the corrected
value is in the final matrix artifact.

## 4. Where the frame time goes

`runtime.measureTimings = true` adds `performance.measure('loop', ...)` around
`viewer.update()` + `viewer.render()`, so CPU submission and GPU execution can be
separated for the 341,989-point, 1080p workload (median of 3 runs):

| Component | p50 | p95 |
| --- | ---: | ---: |
| Frame delta (rAF) | 1.00 ms | 1.30 ms |
| Viewer loop CPU (update + render submission) | 0.90 ms | 1.10 ms |
| GPU frame (`EXT_disjoint_timer_query_webgl2`, wraps `render()`) | 0.63 ms | 0.84 ms |

The loop is **CPU-submission bound**, not GPU bound: 0.90 ms of JavaScript per
frame against 0.63 ms of GPU work. At 60 Hz that is 5 % of the frame budget and
at 144 Hz 13 %, so no optimization was applied; the measurement is recorded
because it explains the gap to the legacy build (§ `legacy-comparison.md`).

Enabling `runtime.measureTimings` used to throw `ReferenceError: resolveQueries
is not defined` inside the render loop (dead Potree 1.x timer-query code), which
froze the viewer; the dead block was removed and the flag now works. The
`PointCloudOctree` visibility marks read `runtime.debug.measureTimings`, which
never existed, so they never fired; they now read `runtime.measureTimings`.

## 5. Frame-time percentiles

For the 341,989-point, 1080p workload: p50 1.2 ms, p95 1.7 ms, p99 2.2 ms, and
the worst frame in the 5 s window 3.2 ms — i.e. a 60 Hz budget (16.7 ms) has
roughly 5× headroom, and 144 Hz (6.9 ms) roughly 3×.

## 6. Large dataset over the network (USGS EPT, 13,088,433,078 points)

`https://s3-us-west-2.amazonaws.com/usgs-lidar-public/CA_SanFrancisco_1_B23/ept.json`
(EPSG:3857, 128-node span). Streaming only; nothing is downloaded to disk.

| Scenario | Budget | Rendered points/frame | Nodes | Load promise | First visible | avg FPS | GPU ms | GPU util avg/peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| remote-ept-2m | 2 M | 866,039 | 82 | 649 ms | 891 ms | 1169 | 0.575 | 75 % / — |
| remote-ept-10m | 10 M | 632,130 | 74 | 652 ms | 938 ms | 1016 | 0.467 | 70 % / — |

Both runs render ~0.6–0.9 M points per frame in the measured window; the 10 M
budget does not reach its target within the 6 s settle because node arrival is
network-bound. This is a streaming-throughput limitation of the test window, not
a GPU limit, and no claim is made here about sustaining 10 M points from a
local server.

## 7. Stability and thermals

- 30-minute soak: see `gpu-memory-lifecycle.md` and the `-soak30` artifact.
- Peak temperature across all scenarios: 83 °C (baseline-2160p, budget-500k,
  remote-ept-2m). No thermal throttling was observed: the GPU kept its boost
  clock at 1830 MHz and power stayed at ~93–107 W of the card's 160 W limit.
- System-wide VRAM use peaked at 1.72 GB of 6,144 MiB. Per-process WebGL memory
  is **NOT_SUPPORTED**: ANGLE/D3D11 exposes no per-process query, and
  `nvidia-smi` only reports whole-device usage. It is never inferred from the
  JavaScript heap.
- Chrome process RSS: **NOT_SUPPORTED** in this environment. The PowerShell
  sampler that sums `chrome.exe` working sets returned no samples while the
  Playwright-managed Chromium was running, so the column is reported as null
  rather than estimated.

## 8. Artifacts

- `benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-2026-12-13T12-23-55-096Z/` —
  core matrix, 22 scenarios × 3 repeats, JSON + HTML + 66 screenshots.
- `benchmarks/results/2.0.0-alpha.1-rtx2060-2026-12-13T11-34-54-371Z.{json,html}` —
  `benchmarks/run.mjs --require-gpu` baseline artifact.
- `benchmarks/results/matrix-*-rtx2060-stress*/` — lifecycle runs.
- All artifacts record commit, scenario parameters, dataset and sensor samples.

## 9. Limitations

1. Frame delivery (FPS) saturates around 900–1,100 Hz because Chrome's frame
   scheduler throttles the uncapped rAF; the GPU is idle between frames
   (utilisation 48–86 %). GPU frame time is the authoritative number.
2. Per-process GPU memory and Chrome RSS are unavailable (section 6).
3. The local fixtures are too small to exercise 2 M–20 M point budgets; only
   the remote EPT exercises larger budgets, and it is network-bound.
4. Run-to-run FPS spread is ±15–20 % on this consumer machine (background
   Windows services, shared PCIe); medians of 3 and the min–max range are
   reported instead of a single number.
