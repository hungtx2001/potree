# Performance optimization — Potree2 viewer

Work order: performance, FPS and memory optimization on `refactor/npm-package`.
Baseline commit: `24ebc913`. Measurement was performed on the VPS (Linux ARM64,
Chromium 141, ANGLE/SwiftShader software WebGL 2). No physical GPU was used.

## Environment and method

- Harness: `tests/browser/benchmark.html` + `benchmark-main.js` (draw-call/pixel
  point instrumentation, GPU timer query when available).
- Datasets: `pointclouds/lion_takanawa/cloud.js`; 1 or 4 simultaneous copies.
- Viewports: 320x200 (CPU-isolating), 640x400 (4 clouds), 1280x800 (GPU run).
- Settings: point budget 1,000,000 (1,500,000 for 4 clouds), orbit motion,
  2 s settle, 2 s warmup, 6 s sample, `timings=1`.
- Baseline and candidate were run **interleaved, five repetitions each**, from a
  clean `24ebc913` worktree and the optimized tree, using the same harness.
  Results: `results/before-after-small-320x200.json`,
  `results/before-after-4cloud-640x400.json`.
- GL-call probe: wraps the live WebGL2 context instance and counts calls in the
  `frames` stage; output in `results/gl-calls.txt`.
- CPU marks (`update`, `render`, `loop`) come from `runtime.measureTimings`.
  Frame-time and FPS figures on SwiftShader are not GPU-representative; they are
  reported only to show that no regression was introduced.

## Result summary (median of five interleaved runs)

| Workload | Metric | Baseline `24ebc913` | Optimized | Change |
|---|---:|---:|---:|---:|
| 1 cloud, 320x200 | loop CPU | 1.30 ms | 0.80 ms | −38% |
| 1 cloud, 320x200 | update CPU | 0.30 ms | 0.20 ms | −33% |
| 1 cloud, 320x200 | render CPU | 0.60 ms | 0.40 ms | −33% |
| 1 cloud, 320x200 | avg FPS | 60.00 | 60.00 | vsync-limited, neutral |
| 1 cloud, 320x200 | 1% low FPS | 52.63 | 53.76 | +2.1% |
| 1 cloud, 320x200 | p95 / p99 frame | 17.8 / 19.0 ms | 17.7 / 18.6 ms | within noise |
| 4 clouds, 640x400 | loop CPU | 5.20 ms | 4.00–5.80 ms | neutral in run median |
| 4 clouds, 640x400 | update CPU | 1.30–1.40 ms | 1.00–1.10 ms | −20% |
| 4 clouds, 640x400 | render CPU | 3.70–3.90 ms | 2.40 ms | −35% |
| 4 clouds, 640x400 | draw calls/frame | 197 | 197 | unchanged |
| React UI, one orbit drag | React commits | 59 | 0 | −100% |
| GL calls/frame (4 clouds) | `vertexAttribPointer` | 1052 | 8 | −99.2% |
| GL calls/frame (4 clouds) | `enableVertexAttribArray` | 1050 | 6 | −99.4% |
| GL calls/frame (4 clouds) | `bindBuffer(ARRAY_BUFFER)` | 1054 | 10 | −99.0% |
| GL calls/frame (4 clouds) | `useProgram` | 10.7 | 6.5 | −39% |

The 4-cloud FPS on SwiftShader stayed around 10.9 (baseline 10.95); p95/p99
frame time was worse in that run (108.7/125.4 → 127.2/173.8 ms) while the CPU
submission cost fell. The machine also ran an unrelated `rustc` build during
some runs, so frame-time tails are not a stable signal. **No FPS claim is made
for physical-GPU work.**

## Optimizations applied (all image-neutral)

| Change | File | Evidence |
|---|---|---|
| Shader defines/source rebuild and program relink now only when the define block or `material.needsUpdate` changes; program unbind moved below the cache lookup | `src/core/rendering/PotreeRenderer.ts` | Previously rebuilt ~50 KB of shader strings and did `useProgram(null)` per octree per frame; `useProgram` 10.7 → 6.5/frame |
| VAO attribute pointers are specified once per program instead of every node; invalidated by create/update/extra-attribute paths | `PotreeRenderer.ts` | 1052 → 8 `vertexAttribPointer`/frame |
| Clip-polygon uniforms/vertices and base matrices are computed once per render pass, not per node | `PotreeRenderer.ts` | removes O(nodes × polygons) matrix clones/arrays |
| Projection inverse cached by projection-matrix identity | `PotreeRenderer.ts` | removes a clone+invert per frame |
| Per-node forced `updateMatrixWorld(true)` removed; one tree update per render pass | `PotreeRenderer.ts` | report: 4–5% allocations, up to 5% JS CPU |
| Visibility loop scratch arrays; camera basis, classification texture and world bounding box cached | `src/viewer/viewer.ts` | update CPU −20…−33% |
| Classification texture recomputed only after `setClassifications` / visibility changes | `viewer.ts`, `PointCloudMaterial` use | previously 256 entries + closure per cloud/frame |
| Compass update returns when hidden | `src/core/tools/Compass.ts` | hidden by default; removes per-frame vectors/DOM writes |
| Empty tool overlay scenes skip their render pass | `MeasuringTool`, `ProfileTool`, `ScreenBoxSelectTool`, `VolumeTool` | four fewer render passes/frame in the default viewer |
| Camera-animation path rebuild only when control points/type change and visible or playing; single control point no longer throws | `src/core/tools/CameraAnimation.ts` | audit measured 4.2 ms/frame while not playing |
| Cesium `directCamera` ownership respected; Potree no longer overwrites Cesium camera pose every frame | `viewer.ts` | removes two lookAt/up computations per frame while Cesium owns the camera |
| EDL shadow map allocated lazily; hidden-cloud attributes restored after shadow pass; EDL targets disposed on toggle/destroy | `EDLRenderer.ts` | 32 MB shadow target deferred; lifecycle fix for hidden clouds |
| Old scene clouds removed from the global visibility cache on `setScene` | `viewer.ts` | old-scene tree no longer pinned by the cache |
| Pooled workers drop `onmessage`/`onerror` on return | `WorkerPool.ts` | previous consumer's node tree no longer pinned |
| EPT/COPC root node eviction disposes its geometry | `PointCloudEptGeometry.ts` | root eviction previously did nothing and left geometry in LRU accounting |
| Toolbar no longer re-renders on every `camera_changed`; camera-mode active state subscribes to the store instead | `src/react/FloatingToolbar.tsx` | one orbit drag: 59 → 0 React commits, toolbar active state still verified |
| Adaptive camera matrices (`cameraP`/`cameraO`) updated even with zero annotations | `viewer.ts` | required for raycasts after a camera-mode switch; regression found by N07 |

## Memory / lifecycle evidence

- Existing 500-cycle and 30-minute soak artifacts from the PC-acceptance commit
  `3566745d` show a flat plateau (heap 18.3–22.3 MiB, stable buffers/shaders/
  textures). This work order did not rerun the full 30-minute soak; the audit
  found no leak in that path and fixed the eviction/scene-switch retention paths
  listed above. Full soak and 500-cycle revalidation remain part of the Windows
  GPU acceptance run.
- Memory audit report: `docs/functional-audit/agents/perf-memory-report.md`.

## Reference baseline (PC acceptance artifacts, commit `3566745d`)

- Potree2 + RTX 2060, 1080p: 143.99 avg FPS, 121.95 1% low, 8.2 ms p95,
  117.7 ms load, heap 29.8 MB after load, ~30 MB after three load cycles.
- Legacy 1.8 artifact in that set reports WebGL1 and 2060 FPS, i.e. an invalid
  software/uncapped comparison; it is not used as a performance reference.
- VPS SwiftShader baseline at that time: 11.4 FPS, 87.6 ms p95, 672 ms load.
  The current VPS baseline with the same harness is ~11 FPS at 1280x800.

## Verification

- `npm run typecheck`, `npm run build`, `npm test` (381 tests), full Playwright
  suite on the final build.
- Image neutrality: the existing pixel/point-membership browser tests pass
  (`rendering-attrs`, `project-roundtrip`, `selection-transform`), plus a
  before/after visual hash comparison. Run-to-run SwiftShader noise is ~66% of
  pixels differing by 1–2 levels; the large-difference ratio stays within the
  same noise band, and no point/attribute test changes.
- Regression tests added: `tests/core/worker-pool.test.ts`, an extra
  `CameraAnimation` hook test, and the camera-mode ray test now exercises the
  `cameraO` update path.

## Limits

- Software WebGL 2 only. The 60 FPS RTX 2060 target is **not claimed** here;
  `docs/release/GPU-ACCEPTANCE.md` contains the Windows procedure.
- Frame pacing/FPS on SwiftShader is dominated by GPU emulation and unrelated
  host load; only CPU marks and GL-call counts are used as optimization proof.
- Cesium's external loop still competes for rAF on SwiftShader; the direct-camera
  write removal reduces redundant work but does not change the shared rAF clock.
