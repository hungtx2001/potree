# Potree2 benchmark

Reproducible loading, frame-timing and heap measurements for the packaged viewer.

The same harness runs on the VPS (Chromium headless + SwiftShader) and on a
Windows PC with a physical GPU. GPU numbers from SwiftShader are not
representative and are reported as `PENDING_PC_VERIFICATION`.

## Commands

```bash
# VPS / CI: software renderer, CPU + JS heap only
npm run benchmark

# PC: requires hardware acceleration; exits 2 if the browser falls back to SwiftShader
npm run benchmark:pc -- --label rtx2060 --cycles 5

# Compare against an earlier JSON artifact
npm run benchmark -- --label after --compare benchmarks/results/<before>.json

# Full PC matrix: budgets, resolutions, EDL, sizing, attributes, motion,
# clipping, tools, multi-cloud, remote EPT, load/dispose stress, soak
node benchmarks/matrix.mjs --label rtx2060 --suite core --repeat 3
node benchmarks/matrix.mjs --suite stress --cycles 500
node benchmarks/matrix.mjs --suite soak --soak-minutes 30

# Pixel-level visual acceptance per render mode (+ screenshots)
node benchmarks/visual.mjs --label rtx2060

# Legacy (feature/webodm-sync) hardware run for a paired comparison
node benchmarks/legacy.mjs --label rtx2060 --cycles 3
```

All GPU runners launch Chromium with uncapped frames
(`--disable-frame-rate-limit --disable-gpu-vsync`): the panel reports 143 Hz, so
a vsync-locked rAF would quantise every frame at ~6.9 ms. The legacy runner and
`run.mjs` use the same flags so their numbers are comparable.

Artifacts are written to `benchmarks/results/<version>-<label>-<timestamp>.json`
and `.html`. The JSON contains the renderer string, WebGL2 status, load timings,
frame-time percentiles, heap samples before/after load and after destroy, and
per-cycle heap samples.

## Options

| Flag | Meaning |
| --- | --- |
| `--label <name>` | Artifact label, default `local` |
| `--cycles <n>` | Load/dispose cycles, default 3 |
| `--compare <json>` | Add a comparison table against an earlier artifact |
| `--require-gpu` | Fail with exit 2 unless `WEBGL_debug_renderer_info` reports a hardware renderer |
| `--port <n>` | Vite port, default 4175 |
| `--timeout <ms>` | Page timeout, default 600000 |

## PC prerequisites

- Windows 10/11, Intel Core i5-12400F, NVIDIA RTX 2060 (or comparable).
- Current Chrome/Chromium installed for Playwright (`npx playwright install chromium`).
- Hardware acceleration enabled in the browser.
- Repo at the commit to benchmark, with dependencies installed (`npm ci`) and `dist/` built (`npm run build`) or the benchmark triggers Vite against `dist`.

Run the same command for each revision and compare the JSON files. Do not
compare a SwiftShader run with a hardware run.

## What is measured

- `viewerInitMs`: `new Viewer(container)`.
- `loadMs`: `loadPointCloud(dataset)` promise.
- `firstVisibleMs`: until the point cloud reports loaded visible points.
- Frame times over 5 s after settling: average FPS, 1% low FPS, median/p95/max.
- JS heap (`performance.memory`) before load, after load, after each cycle and after destroy.
- WebGL renderer/vendor via `WEBGL_debug_renderer_info`.
- Canvas count after `viewer.destroy()`.

- `features`: runtime probe of the WebODM-parity GPU state — `setCropPolygon`
  vertex count, `clipSelected` and `clipHighlight` read back after a render.

The matrix and visual runners report real draw calls and rendered points by
patching `drawArrays`/`drawElements` on the WebGL context — the viewer draws
points through raw GL, so three.js `renderer.info` is not a draw-call source.
GPU frame time comes from `EXT_disjoint_timer_query_webgl2` wrapped around
`viewer.render()`.

Per-process GPU memory is `NOT_SUPPORTED` on ANGLE/Direct3D 11 (`nvidia-smi`
reports whole-device memory only), and Chrome process RSS is not observable from
Playwright; both are reported as `null` rather than estimated.

## PC acceptance checklist (visual, not automated by the harness)

The benchmark JSON proves hardware acceleration, timings and heap behaviour. These
parity features still need a human look on a real GPU; record PASS/FAIL next to the run:

- [ ] Touch: single-finger tap places a volume; 600 ms press opens the context/right-click
      action; two fingers pan while pinching.
- [ ] Crop: polygon crop renders a sharp edge at scene scale > 1e6 m (no stair-stepping).
- [ ] Clip: selected/highlighted clip boxes tint differently; dither fade dissolves nodes.
- [ ] POV: an annotation with a camera pose draws a frustum marker over the cloud.
- [ ] Inspector: a picked point lists its attributes with the selected display unit.
- [ ] Profile: axis labels follow the viewer length unit; the profile fills on open.

Mark any item you cannot check as `NOT_SUPPORTED` in the report instead of PASS.
