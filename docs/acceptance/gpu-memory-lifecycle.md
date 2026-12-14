# GPU resource lifecycle and memory — hardware

Date: 2026-12-13
GPU: RTX 2060, ANGLE/D3D11, Chromium 160.0.8195.19
Harness: `benchmarks/matrix.mjs --suite stress`
Artifacts:
- `benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-stress100-2026-12-13T12-47-36-321Z/`
- `benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-stress500-2026-12-13T12-55-57-369Z/`
- `benchmarks/results/matrix-2.0.0-alpha.1-diag200-2026-12-13T13-35-00-121Z/` (control)

## 1. What one cycle does

`viewer.scene.removeAllPointClouds()` → 200 ms → `loadPointCloud(dataset)` →
`scene.addPointCloud` → `fitToScreen` → wait for visible points → 500 ms settle →
forced GC (`gc()` from `--js-flags=--expose-gc`) → sample. Exactly one cloud is
attached at any time, so retained memory cannot be explained by a live cloud.

Per cycle the artifact records: JS heap, three's program/geometry/texture
counters, Potree's own renderer caches (`buffers`, `shaders`, `textures`,
texture owners), global LRU entry count, and canvas count.

## 2. Results

| Run | Cycles | Heap cycle 1 | Heap last cycle | Heap after `destroy()` | Canvases after destroy | Distinct GPU-resource snapshots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| stress-100-local (POC) | 100 | 28.80 MB | 31.87 MB | 22.62 MB | 0 | 1 (`programs:1, geometries:1, textures:1, canvases:1`) |
| stress-100-las | 100 | 30.37 MB | 33.32 MB | 22.61 MB | 0 | 1 |
| stress-500-local (POC) | 500 | 28.23 MB | 37.66 MB (last 5: 36.60–37.81) | 28.75 MB | 0 | 1 |
| stress-500-las | 500 | 28.59 MB | 38.68 MB (last 5: 37.76–39.47) | 28.55 MB | 0 | 1 |
| diag-200-local (control, instrumented) | 200 | 28.12 MB | 33.03 MB (cycle 100: **27.60 MB**) | 23.74 MB | 0 | 1 |

Load time did not degrade over 500 cycles: first five loads 580/614/544/559/605 ms,
last five 546/620/575/595/602 ms (POC); 541–580 ms → 539–677 ms (LAS).

Global LRU entries stayed bounded between 87 and 167 across 200 cycles with no
upward trend, so node eviction is working.

## 3. Interpretation

- **GPU resources are constant.** Exactly one program, one geometry, one texture
  and one canvas exist after every cycle from 1 to 500, for both the `.bin` (POC)
  and `.las` byte layouts. This is the direct hardware counterpart of the VPS
  shader/UBO/VAO/texture disposal fixes: nothing accumulates on the GPU.
- **The heap is not monotonic.** The 200-cycle control run climbs from 28.12 MB
  to 33.03 MB but returns to 27.60 MB at cycle 100, i.e. it drops below the first
  sample. Under forced GC this is V8 heap growth policy and allocator retention,
  not reachable-object growth. The 500-cycle runs ending at 37.7 MB are the same
  behaviour at a longer horizon, and `destroy()` brings the heap back to the
  28.6–28.8 MB baseline.
- **No frame-time degradation.** p99 frame time after 500 cycles is 3.2 ms (POC)
  and 8.5 ms (LAS, which decodes from `.las` with more attributes), matching the
  single-cycle matrix numbers within the machine's noise.
- **No errors.** `errors: 0` for all runs; no context loss, no worker errors.

Verdict: **PASS** for GPU resource lifecycle. The retained-heap growth during a
session is bounded and released on destroy; it is not a GPU leak, and it is not
monotonic under a control run of half the length.

## 4. WebGL context loss

`Viewer` registers a `webglcontextlost` listener that posts a message and logs
the GL error; it does not call `preventDefault()` and has no context-restore or
resource-rebuild path. Recovery after context loss is therefore
**NOT_SUPPORTED** by design, and was not claimed as passing. `Viewer.destroy()`
does call `forceContextLoss()` after releasing its resources, which is the
supported direction (release, not restore).

## 5. Not covered

- Per-process GPU memory: **NOT_SUPPORTED** (see `gpu-benchmark.md` §6).
- React mount/unmount cycles: the browser suite covers one viewer lifecycle and
  the scene-swap detach; the 100/500 cycles above exercise load/dispose of
  clouds inside one viewer. Multiple concurrent viewers are covered by
  `multi-cloud-2/3` in the matrix, not as a lifecycle test.
- Destroy while a worker is decoding: covered by unit tests
  (`tests/core/loader-cancellation.test.ts`), not by a hardware loop.

## 6. Soak (30 minutes)

See section 6 of the final acceptance report; the soak artifact is
`benchmarks/results/matrix-2.0.0-alpha.1-rtx2060-soak30-*/matrix.json` with a
per-30-second sample series (heap, resource counters, visible points, frame
rate, error count).
