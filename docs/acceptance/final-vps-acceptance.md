# Final VPS acceptance — Potree 2.0 (`potree2@2.0.0-alpha.1`)

Date: 2026-12-13
Branch: `refactor/npm-package`
Legacy reference: `origin/feature/webodm-sync` @ `4237c94a`
Environment: Linux VPS, 2 vCPU / ~12 GB RAM, no physical GPU; Chromium with
ANGLE/SwiftShader (WebGL 2). Software rendering is functional proof only, never a
hardware-performance result.

## 1. Verdicts

| Area | Verdict | Evidence |
| :--- | :--- | :--- |
| VPS software acceptance | PASS | Sections 2–7 |
| Independent architecture review | PASS | [architecture-review.md](architecture-review.md) |
| Required feature parity | PASS (no REGRESSION; MISSING listed) | [feature-parity-matrix.md](feature-parity-matrix.md) |
| GIS / mathematical correctness | PASS within stated limits | [gis-correctness.md](gis-correctness.md) |
| Lifecycle & memory | PASS | Section 5, stress artifact |
| NPM package readiness | PASS | Section 6 |
| Independent consumer acceptance | PASS | Section 7 |
| PC hardware acceptance | PENDING_PC_VERIFICATION | Section 9 |
| Stable release readiness | BLOCKED on PC acceptance | Section 9 |

## 2. Architecture review (independent agent)

Report: [architecture-review.md](architecture-review.md). Four defect classes found and fixed,
each with a regression test:

1. **Shared LRU keyed by colliding node ids** — per-class static counters restarted at zero for
   POC, EPT/COPC and OctreeLoader nodes. One process-wide `nextNodeId()` now keeps the key space
   disjoint (`src/core/utils/NodeId.ts`).
2. **Abort → reload races** — each node carries a monotonic `loadRequest`; hierarchy fetch,
   worker success/error and loader catches compare it and discard stale attempts. A stale
   hierarchy rejection cannot clear the new `AbortController` or take its slot.
3. **Abandoned clouds on cancelled loads** — aborted/destroyed loads release the worker slot
   once and never resurrect the node.
4. **Stale visibility cache** — per-cloud visibility and clip-mode changes invalidate the cached
   visibility result.

Follow-up during acceptance: rejected COPC/EPT hierarchy pages now go through the same attempt
guard and `failNodeLoading`, releasing the slot and allowing a retry
(`tests/core/loader-cancellation.test.ts`).

## 3. Feature parity

Full matrix: [feature-parity-matrix.md](feature-parity-matrix.md). Six regressions found and fixed:

| Regression | Fix |
| :--- | :--- |
| `LengthUnits.FEET_US` and NaN measurement labels | corrected conversion and label formatting |
| ClipMethod GLSL protocol values | restored legacy enum values used by shaders |
| Arena4D `.vpc` loading | restored loader routing (handoff without attribute table guarded) |
| Missing `Utils.findClosestGpsTime` | reimplemented |
| CameraAnimation stop/onPlay | restored stop semantics and callback |
| Project save/load of measurement kind, display, lat/lon, normal and annotation links | serialized and restored |

Remaining `MISSING` items (documented, not hidden): roof/perpendicular visuals,
`AnnotationTool.startLookAt`, legacy scene-tree groups for images/geopackages/shapefile/camera
nodes, legacy material/filter sidebar controls, and live Arena4D `.vpc` end-to-end. The parity
round appended in section 10 implements touch long-press/two-finger pan, GPU crop/clip-highlight/
fade, annotation POV marker and inline editing, profile display units, the point-inspector
attribute table and the synchronous `getProfile` path. `.vpc` is
`NOT_TESTED` end-to-end (routing and handoff are unit-tested; no `.vpc` fixture in-repo).

## 4. GIS correctness

Report: [gis-correctness.md](gis-correctness.md). Eight verified defects fixed with fixtures and
independent parsers:

- LAS 1.0–1.2 classification read from byte 15 (byte 16 is scan angle) and split from
  synthetic/key-point/withheld bits (`0x82` → class 2, withheld flag), in both the loader and the
  worker decoder.
- Cesium vertical FOV only derived in landscape; `headingPitchBetween` converts degrees to metres.
- `Utils.getNorthVec` handles `EPSG:*` projections without redefining them.
- LAS export rejects quantised coordinates outside int32 and no longer folds returns 6–7 into
  return 1.
- DXF 2D uses ordinary vertices instead of the 3D-vertex flag.
- DEM raster subtracts `boundingBox.min` and rejects samples outside `[min, max]` before
  quantisation (no `-0` edge overwrite, no clamp onto the last cell).
- `MeasurementEngine` returns 0 for degenerate angle legs.
- Exporters covered by independent re-parsers and edge cases (empty data, large coordinates).

Known limits: no vertical-datum conversion (ellipsoidal ≠ orthometric), COPC floating-origin and
NAD83 handling documented as limitations, not silently approximated.

## 5. Lifecycle, concurrency and memory

Fixes verified by regression tests: insertion cleanup scoped to the active object; scene swap
cancels insertions and drags before switching; viewer scene listeners detached from the old scene
on swap and from the current scene on destroy; HQ splat per-cloud materials disposed on cloud
removal, scene switch and destroy; renderer shader variants/UBOs/VAOs released; shared textures
ref-counted per material slot.

Stress artifact: `benchmarks/results/2.0.0-alpha.1-vps-final3-2026-12-13T09-17-00-326Z.json` —
500 attach/detach cycles on the `lion_takanawa` fixture (51,797 visible points): used JS heap
rose from 22.64 MB after cycle 1 to 23.08 MB after cycle 500 (+0.44 MB, +1.9 %, inside GC
noise), post-destroy heap 20.32 MB (below the first cycle), `canvasAfterDestroy` 0, no page or
console errors. Software renderer (SwiftShader) — functional lifecycle proof only.

## 6. Package validation

| Gate | Result |
| :--- | :--- |
| `npm run typecheck` | PASS |
| `npm run lint` | PASS, 3 pre-existing warnings (duplicate enum values, legacy `this` alias) |
| `npm test` | 37 files / 225 tests PASS |
| `npm run build` | PASS (ESM + CJS + d.ts/d.cts + scoped CSS + workers) |
| `npm run test:browser` | 3/3 PASS (formats/LAZ/COPC/EPT, React UI, scene swap) |
| `publint` / `attw` | PASS (`npm run package:validate`) |

Bundle sizes (ESM / gzip / CJS):

| Entry | ESM | gzip | CJS |
| :--- | ---: | ---: | ---: |
| `potree2` | 27.12 kB | 6.87 kB | 22.79 kB |
| `potree2/core` | 541.63 kB | 129.90 kB | 426.59 kB |
| `potree2/react` | 126.99 kB | 24.16 kB | 80.16 kB |
| `potree2/cesium` | 0.21 kB | 0.15 kB | 0.29 kB |

## 7. Independent consumer acceptance

`node scripts/verify-package.mjs` (no `npm link`, no workspace alias; installs the real tarball)
→ **23/23 PASS** on the final HEAD:

- tarball contents: only `dist/`, `resources/`, `package.json`, README/licence; 151 declaration
  files, no source, tests or fixtures;
- Node ESM + CJS + headless Core import; TypeScript `NodeNext`; Vite production (CSS scoped to
  `.potree_container`); React 19 StrictMode; Webpack 5; Next.js client-only (SSR safe); Cesium
  peer integration; base-prefixed subpath deployment;
- packed browser run: Potree 2.0, Potree 1.x, LAZ, COPC and EPT binary/laz/zstd datasets load
  and render.

Tarball: `potree2-2.0.0-alpha.1.tgz` at the repository root after `npm pack`
(4,588,270 bytes, 540 files).

## 8. Artifacts

- Head commit and tarball path: recorded in the final chat report (working tree clean).
- Benchmarks: `benchmarks/results/` JSON + HTML. Final 500-cycle run: 649.9 ms initial load,
  141.4 ms to first visible point, 51,797 visible points, 0 canvases after destroy.
- Package validation: `publint` "All good"; `attw --profile node16` green for node16 CJS, node16
  ESM and bundler on every entry; `potree2/css` excluded as a stylesheet entry.
- Legacy comparison: [legacy-benchmark.md](legacy-benchmark.md) (Node 16/18/20/24 build recovery;
  paired SwiftShader runs; medians and host-load caveats).

## 9. PC acceptance (PENDING_PC_VERIFICATION)

One command on Windows with a real GPU:

```powershell
powershell -ExecutionPolicy Bypass -File benchmarks/pc-acceptance.ps1
# or: npm run acceptance:pc
```

The script checks Node ≥ 20, runs `npm ci`, builds, runs the browser suite, then runs
`node benchmarks/run.mjs --require-gpu`, which fails instead of recording numbers when Chromium
reports a software renderer. It prints the JSON/HTML report paths and the commit hash.

Still manual on PC: visual acceptance (EDL look, Cesium alignment against a georeferenced scene,
large-dataset streaming behaviour) and hardware frame-time comparison with the legacy build
(harness: `docs/acceptance/legacy-harness/`).

PENDING_PC_VERIFICATION items: hardware FPS, 1% low, frame-time p50/p95/p99, GPU time/memory,
hardware shader behaviour, large-dataset hardware performance, visual acceptance, and the
hardware legacy comparison.

## 10. Post-acceptance parity round (`b557c0cd`, `57a9465a`, docs commit)

Baseline for this round: `af69f1bc`. Deltas are recorded in
[feature-parity-matrix.md](feature-parity-matrix.md) ("Parity delta after `b557c0cd`").
`af69f1bc` remains the reference point for the earlier gates; everything below was re-run on the
new HEAD.

| Area | Verdict | Evidence |
| :--- | :--- | :--- |
| VPS software acceptance | PASS | 265/265 unit tests (45 files), typecheck clean, `npm run build` clean |
| Browser acceptance | PASS | `npm run test:browser` 3/3 (formats/LAZ/dispose, floating React UI, scene swap) |
| Required feature parity | PASS within documented limits | matrix delta section; remaining `MISSING` listed there |
| Lifecycle & memory | PASS | 500-cycle stress on `vps-stress500-head`: first-decile 23.88 MB → last-decile 24.71 MB (+0.83 MB), max 25.06 MB, after destroy 20.57 MB, 0 canvases |
| NPM package readiness | PASS | `npm pack` 4,609,106 B packed / 9,481,840 B unpacked, 544 entries; publint + attw node16/bundler green |
| Independent consumer acceptance | PASS | `scripts/verify-package.mjs` 23/23 from the fresh tarball |
| Benchmark harness | PASS (VPS) | `vps-features` run records crop/clip-highlight probe; Windows spawn fixed |
| PC hardware acceptance | PENDING_PC_VERIFICATION | `benchmarks/README.md` checklist + `npm run acceptance:pc` |
| Stable release readiness | BLOCKED on PC acceptance | no software blocker left |

Parity features added and unit/browser-verified in this round: touch-to-mouse synthesis with a
600 ms long press and per-gesture `touchcancel` teardown, two-finger centroid pan, GPU crop
polygon with double-precision origin, clip selected/highlight uniforms, per-node dither fade,
annotation POV frustum marker rendered through `markerScene`, inline title/description editing,
React point-attribute inspector, profile display units, HQ splat toggle, and the synchronous
`getProfile`/`getPointsInProfile` path (Z-up XY projection, cumulative segment mileage,
`getChildren()` traversal).

Visual GPU output for crop/highlight/fade/POV is `PENDING_PC_VERIFICATION`; SwiftShader only
proves the shaders compile and draw. Tarball for hand-off:
`/tmp/potree2-acceptance/potree2-2.0.0-alpha.1.tgz`.
